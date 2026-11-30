import { expect } from '@effect/vitest'
import * as Array from 'effect/Array'
import * as CliError from 'effect/cli/CliError'
import * as CliOutput from 'effect/cli/CliOutput'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Order from 'effect/Order'
import * as Path from 'effect/Path'
import type * as ChildProcess from 'effect/process/ChildProcess'
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import * as Record from 'effect/Record'
import * as Stdio from 'effect/Stdio'
import * as Terminal from 'effect/Terminal'

import type { Host } from '#/models/host.ts'
import { Manifest } from '#/models/manifest.ts'
import type { ManifestData } from '#/models/manifest.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { ManifestInvalid, ManifestService } from '#/services/manifest.ts'
import { Secret } from '#/services/secret.ts'
import type { SecretApi } from '#/services/secret.ts'
import { Tofu } from '#/services/tofu.ts'
import type { TofuApi, TofuInvokeOptions, TofuStage } from '#/services/tofu.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'
import type { ValidationIssue } from '#/utils/validate.ts'

const TestTerminal = Terminal.make({
  columns: Effect.succeed(80),
  rows: Effect.succeed(24),
  size: Effect.die('unused'),
  readInput: Effect.die('unused'),
  readLine: Effect.die('unused'),
  display: () => Effect.void,
})

/**
 * The services `effect/cli` requires, wired for in-process command tests.
 *
 * `it.effect` already provides a fresh `TestConsole`, so it is intentionally
 * not part of this layer; including it would shadow the outer instance.
 */
export const CliTestLayer = Layer.mergeAll(
  FileSystem.layerNoop({}),
  Path.layer,
  Layer.succeed(Terminal.Terminal, TestTerminal),
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make(() => Effect.die('unused')),
  ),
  Stdio.layerTest({}),
  CliOutput.layer(CliOutput.defaultFormatter({ colors: false })),
)

export interface RunnerCall {
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly options: ChildProcess.CommandOptions | undefined
}

export interface TofuCall {
  readonly stage: TofuStage
  readonly args: ReadonlyArray<string>
  readonly options?: TofuInvokeOptions | undefined
}

export const makeWorkspace = (root: WorkspaceApi['root']): WorkspaceApi =>
  Workspace.of({
    root,
    configRoot: Effect.map(root, (found) => `${found}/config`),
    status: Effect.die('unused'),
  })

export const makeRunner = (execute: CommandRunnerApi['execute']) =>
  CommandRunner.of({ execute, run: () => Effect.die('unused') })

export const makeRunnerRun = (run: CommandRunnerApi['run']) =>
  CommandRunner.of({ execute: () => Effect.die('unused'), run })

/** A deploy-test manifest view: only the host names and host lookup are used. */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- test double, not a public API
export const makeManifest = (
  hosts: ReadonlyArray<string>,
  references: ReadonlyArray<ValidationIssue> = [],
) => {
  const hostRecords = Record.fromEntries(
    Array.map(hosts, (name) => [name, { name } as Host] as const),
  )
  const manifest = {
    hosts: hostRecords,
    hostNames: Array.sort(hosts, Order.String),
    resolveHost: (name: string) => Record.get(hostRecords, name),
    resolveUser: () => Option.none(),
  } as unknown as Manifest

  return ManifestService.of({
    manifest: Effect.succeed(manifest),
    validate: () => Effect.succeed(references),
  })
}

const manifestPath = '/repo/config/manifest.json'

const manifestIssuePath = (path: string): string =>
  path === '' ? manifestPath : `${manifestPath}#${path}`

/** A real manifest model for tests. */
export const makeManifestModel = (
  data: ManifestData = validManifest,
): Effect.Effect<Manifest, ManifestInvalid> =>
  Manifest.fromUnknown(data).pipe(
    Effect.mapError((cause) =>
      ManifestInvalid.make({
        path: manifestPath,
        reason: cause.message,
        issues: Array.map(cause.issues, (issue) => ({
          code: 'manifest-invalid' as const,
          path: manifestIssuePath(issue.path),
          message: issue.message,
        })),
      }),
    ),
  )

export const makeSecret = (decrypt: SecretApi['decrypt']) => Secret.of({ decrypt })

/** The home-manager `custom.*` options used by host fixtures. */
export const homeConfig = (globalPackages: ReadonlyArray<string> = []) => ({
  nix: { injectAccessTokens: true },
  ecmascript: { globalPackages },
})

/** The NixOS `custom.*` options used by host fixtures. */
export const nixosSystemConfig = () => ({
  msmtp: { enable: true },
  openssh: { enable: true },
  postgresql: { enable: false },
  smartd: { enable: true },
  tailscale: { enable: true, advertiseExitNode: true },
  traefik: { enable: false, dynamicConfigOptions: {} },
  vaultwarden: { enable: false },
})

/** The nix-darwin `custom.*` options used by host fixtures. */
export const darwinSystemConfig = () => ({
  openssh: { enable: true },
  tailscale: { enable: true, advertiseExitNode: true },
  traefik: { enable: false, dynamicConfigOptions: {} },
})

/** A schema-valid Linux host record used by manifest and service fixtures. */
export const nixosHost = (person: string) => ({
  system: 'x86_64-linux' as const,
  nixSystemConfigurations: nixosSystemConfig(),
  user: { person, nixHomeConfigurations: homeConfig() },
})

/** A schema-valid Darwin host record used by manifest and service fixtures. */
export const darwinHost = (person: string) => ({
  system: 'aarch64-darwin' as const,
  nixSystemConfigurations: darwinSystemConfig(),
  user: { person, nixHomeConfigurations: homeConfig() },
})

/** A schema-valid manifest used by CLI command tests. */
export const validManifest: ManifestData = {
  home: { timeZone: 'UTC' },
  static: {
    network: { domain: 'example.com' },
    smtp: { host: 'smtp.example.com', user: 'alice', starttlsPort: 587 },
  },
  hosts: {
    'intel-nixos': nixosHost('alice'),
    'm1-mac': {
      ...darwinHost('alice'),
      user: {
        ...darwinHost('alice').user,
        name: 'alice',
        email: 'alice@example.com',
      },
    },
  },
  users: {
    alice: {
      email: 'alice@example.com',
      sshPublicKey:
        'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com',
      authorizedUsers: [],
    },
  },
}

export const makeTofu = (invokeTofu: TofuApi['invokeTofu']) => Tofu.of({ invokeTofu })

export const expectUserError = (error: unknown): void => {
  expect(CliError.isCliError(error)).toBe(true)
  if (!CliError.isCliError(error)) return
  expect(error._tag).toBe('UserError')
}

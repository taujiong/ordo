import { expect } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as CliOutput from 'effect/cli/CliOutput'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import type * as ChildProcess from 'effect/process/ChildProcess'
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import * as Stdio from 'effect/Stdio'
import * as Terminal from 'effect/Terminal'

import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { Manifest } from '#/services/manifest.ts'
import type { ManifestApi, ManifestData } from '#/services/manifest.ts'
import { Secret } from '#/services/secret.ts'
import type { SecretApi } from '#/services/secret.ts'
import { Tofu } from '#/services/tofu.ts'
import type { TofuApi, TofuInvokeOptions, TofuStage } from '#/services/tofu.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'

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

export const makeWorkspace = (root: WorkspaceApi['root']) =>
  Workspace.of({ root, status: Effect.die('unused') })

export const makeRunner = (execute: CommandRunnerApi['execute']) =>
  CommandRunner.of({ execute, run: () => Effect.die('unused') })

export const makeRunnerRun = (run: CommandRunnerApi['run']) =>
  CommandRunner.of({ execute: () => Effect.die('unused'), run })

export const makeManifest = (hosts: ManifestApi['hosts']) => Manifest.of({ hosts })

export const makeSecret = (decrypt: SecretApi['decrypt']) => Secret.of({ decrypt })

/** A schema-valid manifest that mirrors the current `config/manifest.json` shape. */
export const validManifest: ManifestData = {
  home: { timeZone: 'UTC' },
  static: {
    network: { domain: 'example.com' },
    smtp: { host: 'smtp.resend.com', user: 'resend', starttlsPort: 587 },
  },
  hosts: {
    'intel-nixos': { system: 'x86_64-linux', primaryUser: 'alice' },
    'm1-mac': { system: 'aarch64-darwin', primaryUser: 'alice' },
  },
  users: {
    alice: {
      email: 'alice@example.com',
      sshPublicKey:
        'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com',
      authorizedUsers: ['alice'],
    },
    alice: {
      email: 'alice@example.com',
      sshPublicKey:
        'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIATZDBVpAns4Xi8Ehi7i5Q+WN8Wkfv6S5n7UNuK+SRhJ bob@example.com',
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

import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Option from 'effect/Option'

import type { Host } from '#/models/host.ts'
import { Manifest } from '#/models/manifest.ts'
import { CommandRunError, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunResult } from '#/services/command-runner.ts'
import type { SecretRequirement } from '#/services/secret.ts'
import { WorkspaceService } from '#/services/workspace.ts'
import { WorkspaceNotFound } from '#/services/workspace.ts'
import { darwinHost, makeRunnerRun, makeWorkspace, validManifest } from '#/test-support.ts'
import type { RunnerCall } from '#/test-support.ts'
import { hostSecretRequirements, userSecretRequirements } from '#/utils/nix-sops-secret.ts'
import type { SecretRequirementError } from '#/utils/nix-sops-secret.ts'

interface Fixture {
  readonly host: Host
}

const load = (data = validManifest, hostName = 'intel-nixos') =>
  Effect.gen(function* () {
    const manifest = yield* Manifest.fromUnknown(data)
    return { host: Option.getOrThrow(manifest.resolveHost(hostName)) } satisfies Fixture
  })

const recordRun = (calls: RunnerCall[], result: CommandRunResult) =>
  makeRunnerRun((command, args, options) =>
    Effect.sync(() => {
      calls.push({ command, args, options })
      return result
    }),
  )

const provideRunner =
  (calls: RunnerCall[], stdout: string, exitCode = 0, stderr = '') =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.provideService(program, CommandRunner, recordRun(calls, { exitCode, stdout, stderr }))

const provideWorkspace =
  (root: Effect.Effect<string, WorkspaceNotFound>) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.provideService(program, WorkspaceService, makeWorkspace(root))

const evaluate = (
  effect: Effect.Effect<
    ReadonlyArray<SecretRequirement>,
    SecretRequirementError,
    WorkspaceService | CommandRunner
  >,
  calls: RunnerCall[],
  stdout: string,
  exitCode = 0,
  stderr = '',
) => {
  const withRunner = provideRunner(calls, stdout, exitCode, stderr)(effect)
  return provideWorkspace(Effect.succeed('/repo'))(withRunner)
}

it.effect('evaluates a NixOS host and parses each sops file into a locator', () => {
  const calls: RunnerCall[] = []
  const stdout = JSON.stringify([
    { key: 'tailscale_auth_key', file: '/repo/config/secrets/hosts/intel-nixos.yaml' },
    { key: 'smtp_password', file: '/nix/store/hash-source/secrets/hosts/intel-nixos.yaml' },
  ])

  return Effect.gen(function* () {
    const { host } = yield* load()
    const requirements = yield* evaluate(hostSecretRequirements(host), calls, stdout)

    expect(requirements).toEqual([
      { locator: { kind: 'host', name: 'intel-nixos' }, key: 'smtp_password' },
      { locator: { kind: 'host', name: 'intel-nixos' }, key: 'tailscale_auth_key' },
    ])
    expect(calls[0]?.command).toBe('nix')
    expect(calls[0]?.args.slice(0, 7)).toEqual([
      'eval',
      '--json',
      '--no-write-lock-file',
      '.#nixosConfigurations.intel-nixos.config.sops.secrets',
      '--override-input',
      'configRoot',
      'path:/repo/config',
    ])
    expect(calls[0]?.args[7]).toBe('--apply')
    expect(calls[0]?.args[8]).toContain('builtins.attrNames')
    expect(calls[0]?.options).toEqual({ cwd: '/repo', throwOnExitNonZero: true })
  })
})

it.effect('evaluates a Darwin host', () => {
  const calls: RunnerCall[] = []

  return Effect.gen(function* () {
    const data = {
      ...validManifest,
      hosts: { 'm1-mac': darwinHost('alice') },
    }
    const { host } = yield* load(data, 'm1-mac')
    yield* evaluate(hostSecretRequirements(host), calls, '[]')

    expect(calls[0]?.args[3]).toBe('.#darwinConfigurations.m1-mac.config.sops.secrets')
  })
})

it.effect('evaluates the resolved home-manager account', () => {
  const calls: RunnerCall[] = []

  return Effect.gen(function* () {
    const data = {
      ...validManifest,
      hosts: {
        'm1-mac': {
          ...darwinHost('alice'),
          user: {
            ...darwinHost('alice').user,
            name: 'alice-corp',
          },
        },
      },
    }
    const { host } = yield* load(data, 'm1-mac')
    yield* evaluate(userSecretRequirements(host), calls, '[]')

    expect(calls[0]?.args[3]).toBe(
      '.#darwinConfigurations.m1-mac.config.home-manager.users.alice-corp.sops.secrets',
    )
  })
})

it.effect('parses host, user, and stage locators from their files', () => {
  const calls: RunnerCall[] = []
  const stdout = JSON.stringify([
    { key: 'host-key', file: '/repo/config/secrets/hosts/intel-nixos.yaml' },
    { key: 'host-key', file: '/nix/store/hash/config/secrets/hosts/intel-nixos.yaml' },
    { key: 'user-key', file: '/nix/store/hash/config/secrets/users/alice.yaml' },
    { key: 'platform-key', file: '/repo/config/secrets/tofu/platform.yaml' },
    { key: 'foundation-key', file: '/repo/config/secrets/tofu/foundation.yaml' },
  ])

  return Effect.gen(function* () {
    const { host } = yield* load()
    const requirements = yield* evaluate(hostSecretRequirements(host), calls, stdout)

    expect(requirements).toEqual([
      { locator: { kind: 'host', name: 'intel-nixos' }, key: 'host-key' },
      { locator: { kind: 'tofu', stage: 'foundation' }, key: 'foundation-key' },
      { locator: { kind: 'tofu', stage: 'platform' }, key: 'platform-key' },
      { locator: { kind: 'user', name: 'alice' }, key: 'user-key' },
    ])
  })
})

it.effect('deduplicates and sorts requirements', () => {
  const calls: RunnerCall[] = []
  const stdout = JSON.stringify([
    { key: 'b', file: '/repo/config/secrets/hosts/intel-nixos.yaml' },
    { key: 'a', file: '/repo/config/secrets/hosts/intel-nixos.yaml' },
    { key: 'b', file: '/nix/store/hash-source/secrets/hosts/intel-nixos.yaml' },
  ])

  return Effect.gen(function* () {
    const { host } = yield* load()
    const requirements = yield* evaluate(hostSecretRequirements(host), calls, stdout)

    expect(requirements).toEqual([
      { locator: { kind: 'host', name: 'intel-nixos' }, key: 'a' },
      { locator: { kind: 'host', name: 'intel-nixos' }, key: 'b' },
    ])
  })
})

it.effect('fails on a non-zero nix exit', () => {
  const calls: RunnerCall[] = []

  return Effect.gen(function* () {
    const { host } = yield* load()
    const error = yield* evaluate(
      hostSecretRequirements(host),
      calls,
      '',
      2,
      'error: attribute sops missing',
    ).pipe(Effect.flip)

    expect(error._tag).toBe('CommandExitNonZero')
    if (error._tag !== 'CommandExitNonZero') return
    expect(error.exitCode).toBe(2)
    expect(error.message).toContain('nix eval --json')
    expect(error.message).toContain('error: attribute sops missing')
  })
})

it.effect('dies on a sops file outside the secrets layout', () => {
  const calls: RunnerCall[] = []
  const stdout = JSON.stringify([{ key: 'x', file: '/etc/passwd' }])

  return Effect.gen(function* () {
    const { host } = yield* load()
    const exit = yield* evaluate(hostSecretRequirements(host), calls, stdout).pipe(Effect.exit)

    expect(Exit.hasDies(exit)).toBe(true)
    expect(String(exit)).toContain('/etc/passwd')
  })
})

it.effect('dies on an unknown tofu stage', () => {
  const calls: RunnerCall[] = []
  const stdout = JSON.stringify([{ key: 'x', file: '/repo/config/secrets/tofu/staging.yaml' }])

  return Effect.gen(function* () {
    const { host } = yield* load()
    const exit = yield* evaluate(hostSecretRequirements(host), calls, stdout).pipe(Effect.exit)

    expect(Exit.hasDies(exit)).toBe(true)
    expect(String(exit)).toContain('staging.yaml')
  })
})

it.effect('dies on output that the expression cannot produce', () => {
  const calls: RunnerCall[] = []

  return Effect.gen(function* () {
    const { host } = yield* load()
    const result = yield* evaluate(hostSecretRequirements(host), calls, 'not json').pipe(
      Effect.exit,
    )

    expect(Exit.isFailure(result)).toBe(true)
  })
})

it.effect('propagates a spawn failure', () => {
  const failure = CommandRunError.make({ command: 'nix eval', cause: new Error('boom') })

  return Effect.gen(function* () {
    const { host } = yield* load()
    const error = yield* hostSecretRequirements(host).pipe(
      Effect.provideService(
        CommandRunner,
        makeRunnerRun(() => Effect.fail(failure)),
      ),
      Effect.provideService(WorkspaceService, makeWorkspace(Effect.succeed('/repo'))),
      Effect.flip,
    )

    expect(error).toBe(failure)
  })
})

it.effect('propagates a workspace resolution failure', () => {
  const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })

  return Effect.gen(function* () {
    const { host } = yield* load()
    const error = yield* hostSecretRequirements(host).pipe(
      Effect.provideService(
        CommandRunner,
        makeRunnerRun(() => Effect.die('unused')),
      ),
      Effect.provideService(WorkspaceService, makeWorkspace(Effect.fail(failure))),
      Effect.flip,
    )

    expect(error).toBe(failure)
  })
})

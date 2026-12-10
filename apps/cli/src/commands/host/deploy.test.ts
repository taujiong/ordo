import { expect, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'

import { deployCommand } from '#/commands/host/deploy.ts'
import { CommandExitNonZero, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { ManifestService } from '#/services/manifest.ts'
import type { ManifestApi } from '#/services/manifest.ts'
import { SecretService } from '#/services/secret.ts'
import type { SecretApi, SecretEnsureEntry } from '#/services/secret.ts'
import { WorkspaceService } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'
import {
  CliTestLayer,
  expectUserError,
  makeManifest,
  makeRunner,
  makeSecret,
  makeWorkspace,
  validManifest,
} from '#/test-support.ts'
import type { RunnerCall } from '#/test-support.ts'

const runDeploy = Command.runWith(deployCommand, { version: '0.1.0' })

const withCliServices =
  (
    workspace: WorkspaceApi,
    runner: CommandRunnerApi,
    manifest: ManifestApi,
    secret: SecretApi = makeSecret(() => Effect.die('the secret service must not run')),
  ) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.provideService(
      Effect.provideService(
        Effect.provideService(
          Effect.provideService(program, WorkspaceService, workspace),
          CommandRunner,
          runner,
        ),
        ManifestService,
        manifest,
      ),
      SecretService,
      secret,
    )

const recordExecute = (calls: RunnerCall[]): CommandRunnerApi =>
  makeRunner((command, args, options) =>
    Effect.sync(() => {
      calls.push({ command, args, options })
    }),
  )

/** Records the deploy execution and answers the two Nix discovery calls with no secrets. */
const recordExecuteAndDiscovery = (calls: RunnerCall[]): CommandRunnerApi =>
  CommandRunner.of({
    execute: (command, args, options) =>
      Effect.sync(() => {
        calls.push({ command, args, options })
      }),
    run: (command, args, options) =>
      Effect.sync(() => {
        calls.push({ command, args, options })
        return { exitCode: 0, stdout: '[]', stderr: '' }
      }),
  })

it.layer(CliTestLayer, { buildPerTest: true })('host deploy command', (it) => {
  it.effect('checks secrets before deploying the named host', () => {
    const calls: RunnerCall[] = []

    return withCliServices(
      makeWorkspace(Effect.succeed('/repo')),
      recordExecuteAndDiscovery(calls),
      makeManifest(),
    )(
      Effect.gen(function* () {
        yield* runDeploy(['intel-nixos'])

        expect(calls.map((call) => call.command)).toEqual(['nix', 'nix', 'deploy'])
        expect(calls[2]).toMatchObject({
          command: 'deploy',
          args: ['.#intel-nixos', '--', '--override-input', 'configRoot', 'path:/repo/config'],
          options: { cwd: '/repo' },
        })
      }),
    )
  })

  it.effect('composes discovered host and user requirements for ensure', () => {
    const calls: RunnerCall[] = []
    const ensureCalls: Array<ReadonlyArray<SecretEnsureEntry>> = []
    const runner = CommandRunner.of({
      execute: (command, args, options) =>
        Effect.sync(() => {
          calls.push({ command, args, options })
        }),
      run: (command, args, options) =>
        Effect.sync(() => {
          calls.push({ command, args, options })
          const homeManager = (args[3] ?? '').includes('home-manager')
          const requirement = homeManager
            ? {
                key: 'github_authentication_only_token',
                file: '/nix/store/hash/config/secrets/users/alice.yaml',
              }
            : {
                key: 'smtp_password',
                file: '/nix/store/hash/config/secrets/hosts/intel-nixos.yaml',
              }
          return { exitCode: 0, stdout: JSON.stringify([requirement]), stderr: '' }
        }),
    })
    const secret = makeSecret(
      () => Effect.die('the secret service must not decrypt'),
      () => Effect.die('the secret service must not set'),
      (entries) =>
        Effect.sync(() => {
          ensureCalls.push(entries)
        }),
    )

    return withCliServices(
      makeWorkspace(Effect.succeed('/repo')),
      runner,
      makeManifest(),
      secret,
    )(
      Effect.gen(function* () {
        yield* runDeploy(['intel-nixos'])

        expect(ensureCalls).toHaveLength(1)
        expect(
          (ensureCalls[0] ?? []).map((entry) => ({
            file: entry.requirement.file,
            key: entry.requirement.key,
            kind: entry.context.kind,
            name:
              entry.context.kind === 'host'
                ? entry.context.host.name
                : entry.context.kind === 'user'
                  ? entry.context.user.name
                  : entry.context.stage,
          })),
        ).toEqual([
          {
            file: 'hosts/intel-nixos.yaml',
            key: 'smtp_password',
            kind: 'host',
            name: 'intel-nixos',
          },
          {
            file: 'users/alice.yaml',
            key: 'github_authentication_only_token',
            kind: 'user',
            name: 'alice',
          },
        ])
        expect(calls.at(-1)).toMatchObject({ command: 'deploy' })
      }),
    )
  })

  it.effect('rejects forwarded arguments without a host', () => {
    const calls: RunnerCall[] = []

    return withCliServices(
      makeWorkspace(Effect.succeed('/repo')),
      recordExecute(calls),
      makeManifest(),
    )(
      Effect.gen(function* () {
        const error = yield* runDeploy(['--', '--dry-activate']).pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toBe(
          'Missing host before arguments. Usage: ordo host deploy <host> [<args>...].',
        )
        expect(calls).toHaveLength(0)
      }),
    )
  })

  it.effect('forwards deploy-rs flags before the injected nix override', () => {
    const calls: RunnerCall[] = []

    return withCliServices(
      makeWorkspace(Effect.succeed('/repo')),
      recordExecuteAndDiscovery(calls),
      makeManifest(),
    )(
      Effect.gen(function* () {
        yield* runDeploy(['intel-nixos', '--', '--dry-activate'])

        expect(calls.find((call) => call.command === 'deploy')?.args).toEqual([
          '.#intel-nixos',
          '--dry-activate',
          '--',
          '--override-input',
          'configRoot',
          'path:/repo/config',
        ])
      }),
    )
  })

  it.effect('forwards nix build arguments after the injected override', () => {
    const calls: RunnerCall[] = []

    return withCliServices(
      makeWorkspace(Effect.succeed('/repo')),
      recordExecuteAndDiscovery(calls),
      makeManifest(),
    )(
      Effect.gen(function* () {
        yield* runDeploy(['intel-nixos', '--', '--', '--impure'])

        expect(calls.find((call) => call.command === 'deploy')?.args).toEqual([
          '.#intel-nixos',
          '--',
          '--override-input',
          'configRoot',
          'path:/repo/config',
          '--impure',
        ])
      }),
    )
  })

  it.effect('rejects a host that is missing from the manifest', () => {
    const calls: RunnerCall[] = []

    return withCliServices(
      makeWorkspace(Effect.succeed('/repo')),
      recordExecute(calls),
      makeManifest(),
    )(
      Effect.gen(function* () {
        const error = yield* runDeploy(['sneaky']).pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          "Host 'sneaky' is not in config/manifest.json. Known hosts: intel-nixos, m1-mac.",
        )
        expect(calls).toHaveLength(0)
      }),
    )
  })

  it.effect('rejects a host whose user cannot be resolved', () => {
    return withCliServices(
      makeWorkspace(Effect.succeed('/repo')),
      recordExecute([]),
      makeManifest({ ...validManifest, users: {} }),
    )(
      Effect.gen(function* () {
        const error = yield* runDeploy(['intel-nixos']).pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          "Host 'intel-nixos' does not resolve to a user in config/manifest.json.",
        )
      }),
    )
  })

  it.effect('renders a failed deploy as a UserError', () => {
    const failure = CommandExitNonZero.make({ command: 'deploy .#intel-nixos', exitCode: 2 })
    const runner = CommandRunner.of({
      execute: () => Effect.fail(failure),
      run: () => Effect.succeed({ exitCode: 0, stdout: '[]', stderr: '' }),
    })

    return withCliServices(
      makeWorkspace(Effect.succeed('/repo')),
      runner,
      makeManifest(),
    )(
      Effect.gen(function* () {
        const error = yield* runDeploy(['intel-nixos']).pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          'Command (deploy .#intel-nixos) exited with code 2',
        )
      }),
    )
  })
})

import { expect, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'

import { deployCommand } from '#/commands/host/deploy.ts'
import { CommandExitNonZero, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import type { ManifestApi } from '#/services/manifest.ts'
import {
  NixManifestError,
  NixPrepareError,
  NixService,
  SopsDiscoveryError,
} from '#/services/nix.ts'
import type { NixApi } from '#/services/nix.ts'
import { SecretAccessError, SecretConfigError, SecretService } from '#/services/secret.ts'
import type { SecretApi, SecretRequirement } from '#/services/secret.ts'
import {
  CliTestLayer,
  expectUserError,
  makeHostLayer,
  makeManifest,
  makeNix,
  makeRunner,
  makeSecret,
} from '#/test-support.ts'
import type { RunnerCall } from '#/test-support.ts'

const runDeploy = Command.runWith(deployCommand, { version: '0.1.0' })

const withCliServices =
  (
    runner: CommandRunnerApi,
    manifest: ManifestApi,
    nix: NixApi = makeNix(),
    secret: SecretApi = makeSecret(() => Effect.die('the secret service must not run')),
  ) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.provideService(
      Effect.provideService(
        Effect.provideService(
          // This test layer has no scoped resources, so building it per invocation is safe.
          // oxlint-disable-next-line effecttsgo/strict-effect-provide
          Effect.provide(program, makeHostLayer(manifest)),
          CommandRunner,
          runner,
        ),
        NixService,
        nix,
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

it.layer(CliTestLayer, { buildPerTest: true })('host deploy command', (it) => {
  it.effect('discovers secrets, ensures them, prepares the tree, then deploys', () => {
    const events: string[] = []
    const discoveryCalls: Array<{ readonly host: string }> = []
    const ensureCalls: Array<ReadonlyArray<SecretRequirement>> = []
    const deployCalls: RunnerCall[] = []
    const hostRequirement: SecretRequirement = {
      locator: { kind: 'host', name: 'intel-nixos' },
      key: 'smtp_password',
    }
    const userRequirement: SecretRequirement = {
      locator: { kind: 'user', name: 'alice' },
      key: 'github_authentication_only_token',
    }
    const nix = makeNix(
      Effect.sync(() => {
        events.push('prepare')
        return '/prepared'
      }),
      (host) =>
        Effect.sync(() => {
          events.push('getSopsSecrets')
          discoveryCalls.push({ host: host.name })
          return { host: [hostRequirement], user: [userRequirement] }
        }),
      Effect.sync(() => {
        events.push('generateManifest')
        return '/repo/config/nix.json'
      }),
    )
    const secret = makeSecret(
      () => Effect.die('the secret service must not decrypt'),
      (requirements) =>
        Effect.sync(() => {
          events.push('ensure')
          ensureCalls.push(requirements)
        }),
      Effect.sync(() => {
        events.push('generateConfig')
        return '/repo/config/.sops.yaml'
      }),
    )
    const runner = makeRunner((command, args, options) =>
      Effect.sync(() => {
        events.push('deploy')
        deployCalls.push({ command, args, options })
      }),
    )

    return withCliServices(
      runner,
      makeManifest(),
      nix,
      secret,
    )(
      Effect.gen(function* () {
        yield* runDeploy(['intel-nixos'])

        expect(events).toEqual([
          'generateManifest',
          'generateConfig',
          'getSopsSecrets',
          'ensure',
          'prepare',
          'deploy',
        ])
        expect(discoveryCalls).toEqual([{ host: 'intel-nixos' }])
        expect(ensureCalls).toEqual([[hostRequirement, userRequirement]])
        expect(deployCalls).toHaveLength(1)
        expect(deployCalls[0]).toMatchObject({
          command: 'deploy',
          args: ['.#intel-nixos'],
          options: {
            cwd: '/prepared',
            stdin: 'inherit',
            stdout: 'inherit',
            stderr: 'inherit',
          },
        })
        expect(deployCalls[0]?.args).not.toContain('--override-input')
      }),
    )
  })

  it.effect('forwards deploy-rs flags without a nix separator', () => {
    const calls: RunnerCall[] = []

    return withCliServices(
      recordExecute(calls),
      makeManifest(),
    )(
      Effect.gen(function* () {
        yield* runDeploy(['intel-nixos', '--', '--dry-activate'])

        expect(calls[0]?.args).toEqual(['.#intel-nixos', '--dry-activate'])
      }),
    )
  })

  it.effect('separates nix build arguments with a trailing separator', () => {
    const calls: RunnerCall[] = []

    return withCliServices(
      recordExecute(calls),
      makeManifest(),
    )(
      Effect.gen(function* () {
        yield* runDeploy(['intel-nixos', '--', '--', '--impure'])

        expect(calls[0]?.args).toEqual(['.#intel-nixos', '--', '--impure'])
      }),
    )
  })

  it.effect('rejects forwarded arguments without a host', () => {
    const calls: RunnerCall[] = []
    const nix = makeNix(Effect.die('prepare must not run'), () =>
      Effect.die('discovery must not run'),
    )

    return withCliServices(
      recordExecute(calls),
      makeManifest(),
      nix,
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

  it.effect('rejects an unregistered host before discovering secrets', () => {
    const calls: RunnerCall[] = []
    const nix = makeNix(Effect.die('prepare must not run'), () =>
      Effect.die('discovery must not run'),
    )

    return withCliServices(
      recordExecute(calls),
      makeManifest(),
      nix,
    )(
      Effect.gen(function* () {
        const error = yield* runDeploy(['sneaky']).pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          "Host 'sneaky' is not registered. Known hosts: intel-nixos, m1-mac.",
        )
        expect(calls).toHaveLength(0)
      }),
    )
  })

  it.effect('does not discover when generating the manifest fails', () => {
    const calls: RunnerCall[] = []
    const events: string[] = []
    const failure = NixManifestError.make({ cause: new Error('boom') })
    const nix = makeNix(
      Effect.die('prepare must not run'),
      () => {
        events.push('getSopsSecrets')
        return Effect.die('discovery must not run')
      },
      Effect.fail(failure),
    )

    return withCliServices(
      recordExecute(calls),
      makeManifest(),
      nix,
    )(
      Effect.gen(function* () {
        const error = yield* runDeploy(['intel-nixos']).pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          'The Nix manifest could not be generated',
        )
        expect(events).toEqual([])
        expect(calls).toHaveLength(0)
      }),
    )
  })

  it.effect('does not discover when generating the sops configuration fails', () => {
    const calls: RunnerCall[] = []
    const events: string[] = []
    const nix = makeNix(
      Effect.die('prepare must not run'),
      () => {
        events.push('getSopsSecrets')
        return Effect.die('discovery must not run')
      },
      Effect.sync(() => {
        events.push('generateManifest')
        return '/repo/config/nix.json'
      }),
    )
    const secret = makeSecret(
      () => Effect.die('the secret service must not decrypt'),
      () => {
        events.push('ensure')
        return Effect.die('ensure must not run')
      },
      Effect.fail(SecretConfigError.make({ cause: new Error('bad manifest') })),
    )

    return withCliServices(
      recordExecute(calls),
      makeManifest(),
      nix,
      secret,
    )(
      Effect.gen(function* () {
        const error = yield* runDeploy(['intel-nixos']).pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          'The sops configuration could not be generated',
        )
        expect(events).toEqual(['generateManifest'])
        expect(calls).toHaveLength(0)
      }),
    )
  })

  it.effect('does not deploy when ensuring secrets fails', () => {
    const calls: RunnerCall[] = []
    const failure = SecretAccessError.make({
      file: 'hosts/intel-nixos.yaml',
      cause: CommandExitNonZero.make({ command: 'sops', exitCode: 1 }),
    })
    const secret = makeSecret(
      () => Effect.die('the secret service must not decrypt'),
      () => Effect.fail(failure),
    )

    return withCliServices(
      recordExecute(calls),
      makeManifest(),
      makeNix(),
      secret,
    )(
      Effect.gen(function* () {
        const error = yield* runDeploy(['intel-nixos']).pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          'Failed to access the sops secrets in hosts/intel-nixos.yaml',
        )
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          'Command (sops) exited with code 1',
        )
        expect(calls).toHaveLength(0)
      }),
    )
  })

  it.effect('does not ensure or prepare when secret discovery fails', () => {
    const calls: RunnerCall[] = []
    const events: string[] = []
    const nix = makeNix(
      Effect.sync(() => {
        events.push('prepare')
        return '/prepared'
      }),
      () =>
        Effect.fail(
          SopsDiscoveryError.make({
            host: 'intel-nixos',
            cause: new Error('discovery failed'),
          }),
        ),
    )
    const secret = makeSecret(
      () => Effect.die('the secret service must not decrypt'),
      () =>
        Effect.sync(() => {
          events.push('ensure')
        }),
    )

    return withCliServices(
      recordExecute(calls),
      makeManifest(),
      nix,
      secret,
    )(
      Effect.gen(function* () {
        const error = yield* runDeploy(['intel-nixos']).pipe(Effect.flip)

        expectUserError(error)
        expect(events).toEqual([])
        expect(calls).toHaveLength(0)
      }),
    )
  })

  it.effect('renders a failed prepare as a UserError without deploying', () => {
    const calls: RunnerCall[] = []
    const failure = NixPrepareError.make({ cause: new Error('boom') })
    const nix = makeNix(failure.pipe(Effect.fail))

    return withCliServices(
      recordExecute(calls),
      makeManifest(),
      nix,
    )(
      Effect.gen(function* () {
        const error = yield* runDeploy(['intel-nixos']).pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          'The Nix deployment tree could not be prepared',
        )
        expect(calls).toHaveLength(0)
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

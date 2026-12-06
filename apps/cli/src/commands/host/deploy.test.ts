import { expect, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'

import { deployCommand } from '#/commands/host/deploy.ts'
import { CommandExitNonZero, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { ManifestService } from '#/services/manifest.ts'
import type { ManifestApi } from '#/services/manifest.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'
import {
  CliTestLayer,
  expectUserError,
  makeManifest,
  makeRunner,
  makeWorkspace,
} from '#/test-support.ts'
import type { RunnerCall } from '#/test-support.ts'

const runDeploy = Command.runWith(deployCommand, { version: '0.1.0' })

const HOSTS = ['intel-nixos', 'm1-mac', 'test-host']

const withCliServices =
  (workspace: WorkspaceApi, runner: CommandRunnerApi, manifest: ManifestApi) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.provideService(
      Effect.provideService(
        Effect.provideService(program, Workspace, workspace),
        CommandRunner,
        runner,
      ),
      ManifestService,
      manifest,
    )

const recordRunner = (calls: RunnerCall[]): CommandRunnerApi =>
  makeRunner((command, args, options) =>
    Effect.sync(() => {
      calls.push({ command, args, options })
    }),
  )

it.layer(CliTestLayer, { buildPerTest: true })('host deploy command', (it) => {
  it.effect('deploys the named host with the local config override', () => {
    const calls: RunnerCall[] = []
    const workspace = makeWorkspace(Effect.succeed('/repo'))

    return withCliServices(
      workspace,
      recordRunner(calls),
      makeManifest(HOSTS),
    )(
      Effect.gen(function* () {
        yield* runDeploy(['intel-nixos'])

        expect(calls[0]).toMatchObject({
          command: 'deploy',
          args: ['.#intel-nixos', '--', '--override-input', 'configRoot', 'path:/repo/config'],
          options: { cwd: '/repo' },
        })
      }),
    )
  })

  it.effect('rejects forwarded arguments without a host', () => {
    const calls: RunnerCall[] = []

    return withCliServices(
      makeWorkspace(Effect.succeed('/repo')),
      recordRunner(calls),
      makeManifest(HOSTS),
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
      recordRunner(calls),
      makeManifest(HOSTS),
    )(
      Effect.gen(function* () {
        yield* runDeploy(['test-host', '--', '--dry-activate'])

        expect(calls[0]?.args).toEqual([
          '.#test-host',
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
      recordRunner(calls),
      makeManifest(HOSTS),
    )(
      Effect.gen(function* () {
        yield* runDeploy(['test-host', '--', '--', '--impure'])

        expect(calls[0]?.args).toEqual([
          '.#test-host',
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
      recordRunner(calls),
      makeManifest(HOSTS),
    )(
      Effect.gen(function* () {
        const error = yield* runDeploy(['sneaky']).pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          "Host 'sneaky' is not in config/manifest.json. Known hosts: intel-nixos, m1-mac, test-host.",
        )
        expect(calls).toHaveLength(0)
      }),
    )
  })

  it.effect('renders a failed deploy as a UserError', () => {
    const failure = CommandExitNonZero.make({ command: 'deploy .#intel-nixos', exitCode: 2 })
    const runner = makeRunner(() => Effect.fail(failure))

    return withCliServices(
      makeWorkspace(Effect.succeed('/repo')),
      runner,
      makeManifest(HOSTS),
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

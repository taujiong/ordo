import { hostname } from 'node:os'

import { expect, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'

import { deployCommand } from '#/commands/host/deploy.ts'
import { CommandExitNonZero, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { Manifest } from '#/services/manifest.ts'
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

const HOSTS = ['intel-nixos', 'm1-mac', 'nas']

const withCliServices =
  (workspace: WorkspaceApi, runner: CommandRunnerApi, manifest: ManifestApi) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.provideService(
      Effect.provideService(
        Effect.provideService(program, Workspace, workspace),
        CommandRunner,
        runner,
      ),
      Manifest,
      manifest,
    )

const recordRunner = (calls: RunnerCall[]): CommandRunnerApi =>
  makeRunner((command, args, options) =>
    Effect.sync(() => {
      calls.push({ command, args, options })
    }),
  )

it.layer(CliTestLayer, { buildPerTest: true })('host deploy command', (it) => {
  it.effect('deploys the current hostname with the local config override', () => {
    const calls: RunnerCall[] = []
    const workspace = makeWorkspace(Effect.succeed('/repo'))
    const manifest = makeManifest(Effect.succeed([...HOSTS, hostname()]))

    return withCliServices(
      workspace,
      recordRunner(calls),
      manifest,
    )(
      Effect.gen(function* () {
        yield* runDeploy([])

        expect(calls[0]).toMatchObject({
          command: 'deploy',
          args: [`.#${hostname()}`, '--', '--override-input', 'configRoot', 'path:/repo/config'],
          options: { cwd: '/repo' },
        })
      }),
    )
  })

  it.effect('forwards deploy-rs flags before the injected nix override', () => {
    const calls: RunnerCall[] = []

    return withCliServices(
      makeWorkspace(Effect.succeed('/repo')),
      recordRunner(calls),
      makeManifest(Effect.succeed(HOSTS)),
    )(
      Effect.gen(function* () {
        yield* runDeploy(['--host', 'nas', '--', '--dry-activate'])

        expect(calls[0]?.args).toEqual([
          '.#nas',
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
      makeManifest(Effect.succeed(HOSTS)),
    )(
      Effect.gen(function* () {
        yield* runDeploy(['--host', 'nas', '--', '--', '--impure'])

        expect(calls[0]?.args).toEqual([
          '.#nas',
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
      makeManifest(Effect.succeed(HOSTS)),
    )(
      Effect.gen(function* () {
        const error = yield* runDeploy(['--host', 'sneaky']).pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          "Host 'sneaky' is not in config/manifest.json. Known hosts: intel-nixos, m1-mac, nas.",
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
      makeManifest(Effect.succeed(HOSTS)),
    )(
      Effect.gen(function* () {
        const error = yield* runDeploy(['--host', 'intel-nixos']).pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          'Command (deploy .#intel-nixos) exited with code 2',
        )
      }),
    )
  })
})

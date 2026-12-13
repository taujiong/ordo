import { expect, it } from '@effect/vitest'
import * as Array from 'effect/Array'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as TestConsole from 'effect/testing/TestConsole'

import { bootstrapCommand } from '#/commands/workspace/bootstrap.ts'
import { CommandExitNonZero, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { TofuInvocationError, TofuService } from '#/services/tofu.ts'
import type { TofuApi } from '#/services/tofu.ts'
import { WorkspaceNotFound, WorkspaceService } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'
import {
  CliTestLayer,
  expectUserError,
  makeRunner,
  makeTofu,
  makeWorkspace,
} from '#/test-support.ts'
import type { RunnerCall, TofuCall } from '#/test-support.ts'

const runBootstrap = Command.runWith(bootstrapCommand, { version: '0.1.0' })([])
const runBootstrapAsAuthor = Command.runWith(bootstrapCommand, { version: '0.1.0' })([
  '--role',
  'author',
])

const withCliServices =
  (workspace: WorkspaceApi, runner: CommandRunnerApi, tofu: TofuApi) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.provideService(
      Effect.provideService(
        Effect.provideService(program, WorkspaceService, workspace),
        CommandRunner,
        runner,
      ),
      TofuService,
      tofu,
    )

it.layer(CliTestLayer, { buildPerTest: true })('workspace bootstrap command', (it) => {
  it.effect('installs hooks and initializes both stages for guests', () => {
    const runnerCalls: RunnerCall[] = []
    const tofuCalls: TofuCall[] = []
    const workspace = makeWorkspace(Effect.succeed('/repo'))
    const runner = makeRunner((command, args, options) =>
      Effect.sync(() => {
        runnerCalls.push({ command, args, options })
      }),
    )
    const tofu = makeTofu((stage, args) =>
      Effect.sync(() => {
        tofuCalls.push({ stage, args })
      }),
    )

    return withCliServices(
      workspace,
      runner,
      tofu,
    )(
      Effect.gen(function* () {
        yield* runBootstrap

        expect(
          Array.map(runnerCalls, (call) => `${call.command} ${Array.join(call.args, ' ')}`),
        ).toEqual(['lefthook install'])
        expect(runnerCalls[0]?.options).toMatchObject({
          cwd: '/repo',
          stdin: 'inherit',
          stdout: 'inherit',
          stderr: 'inherit',
        })
        expect(tofuCalls).toEqual([
          {
            stage: 'foundation',
            args: ['init', '-input=false', '-backend=false'],
          },
          {
            stage: 'platform',
            args: ['init', '-input=false', '-backend=false'],
          },
        ])

        const logs = yield* TestConsole.logLines
        expect(logs).toHaveLength(0)
      }),
    )
  })

  it.effect('initializes the remote backend for both stages for the author role', () => {
    const runnerCalls: RunnerCall[] = []
    const tofuCalls: TofuCall[] = []
    const workspace = makeWorkspace(Effect.succeed('/repo'))
    const runner = makeRunner((command, args, options) =>
      Effect.sync(() => {
        runnerCalls.push({ command, args, options })
      }),
    )
    const tofu = makeTofu((stage, args) =>
      Effect.sync(() => {
        tofuCalls.push({ stage, args })
      }),
    )

    return withCliServices(
      workspace,
      runner,
      tofu,
    )(
      Effect.gen(function* () {
        yield* runBootstrapAsAuthor

        expect(Array.map(runnerCalls, (call) => call.command)).toEqual(['lefthook'])
        expect(tofuCalls).toEqual([
          {
            stage: 'foundation',
            args: ['init', '-input=false'],
          },
          {
            stage: 'platform',
            args: ['init', '-input=false'],
          },
        ])
      }),
    )
  })

  it.effect('renders a failed hook installation as a UserError', () => {
    const failure = CommandExitNonZero.make({ command: 'lefthook install', exitCode: 2 })
    const workspace = makeWorkspace(Effect.succeed('/repo'))
    const runner = makeRunner(() => Effect.fail(failure))
    const tofu = makeTofu(() => Effect.die('unused'))

    return withCliServices(
      workspace,
      runner,
      tofu,
    )(
      Effect.gen(function* () {
        const error = yield* runBootstrap.pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          'Command (lefthook install) exited with code 2',
        )

        const errorLines = yield* TestConsole.errorLines
        const errors = Array.join(Array.map(errorLines, String), '\n')
        expect(errors).toContain('ERROR')
        expect(errors).toContain('Command (lefthook install) exited with code 2')
      }),
    )
  })

  it.effect('does not initialize tofu when the root cannot be resolved', () => {
    let executed = false
    const failure = WorkspaceNotFound.make({
      from: '/repo',
      cause: new Error('boom'),
    })
    const workspace = Effect.fail(failure).pipe(makeWorkspace)
    const runner = makeRunner(() =>
      Effect.sync(() => {
        executed = true
      }),
    )
    const tofu = makeTofu(() =>
      Effect.sync(() => {
        executed = true
      }),
    )

    return withCliServices(
      workspace,
      runner,
      tofu,
    )(
      Effect.gen(function* () {
        const error = yield* runBootstrap.pipe(Effect.flip)

        expect(executed).toBe(false)
        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          'Failed to resolve the workspace root',
        )
      }),
    )
  })

  it.effect('renders a failed tofu init as a UserError', () => {
    const failure = TofuInvocationError.make({
      stage: 'foundation',
      cause: CommandExitNonZero.make({
        command: 'tofu init -input=false -backend=false',
        exitCode: 1,
      }),
    })
    const workspace = makeWorkspace(Effect.succeed('/repo'))
    const runner = makeRunner(() => Effect.void)
    const tofu = makeTofu(() => Effect.fail(failure))

    return withCliServices(
      workspace,
      runner,
      tofu,
    )(
      Effect.gen(function* () {
        const error = yield* runBootstrap.pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          'Failed to run OpenTofu for the foundation stage',
        )
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          'Command (tofu init -input=false -backend=false) exited with code 1',
        )
      }),
    )
  })
})

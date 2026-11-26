import { expect, it } from '@effect/vitest'
import * as Array from 'effect/Array'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as TestConsole from 'effect/testing/TestConsole'

import { bootstrapCommand } from '#/commands/workspace/bootstrap.ts'
import { CommandExitNonZero, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { Workspace, WorkspaceNotFound } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'
import { CliTestLayer } from '#/test-support.ts'

const runBootstrap = Command.runWith(bootstrapCommand, { version: '0.1.0' })([])

const makeWorkspace = (root: WorkspaceApi['root']) =>
  Workspace.of({ root, status: Effect.die('unused') })

const makeRunner = (execute: CommandRunnerApi['execute']) =>
  CommandRunner.of({ execute, run: () => Effect.die('unused') })

const withCliServices =
  (workspace: WorkspaceApi, runner: CommandRunnerApi) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.provideService(
      Effect.provideService(program, Workspace, workspace),
      CommandRunner,
      runner,
    )

it.layer(CliTestLayer, { buildPerTest: true })('workspace bootstrap command', (it) => {
  it.effect('resolves the root and installs hooks there', () => {
    const calls: string[] = []
    const workspace = makeWorkspace(
      Effect.sync(() => {
        calls.push('root')
        return '/repo'
      }),
    )
    const runner = makeRunner((command, args, options) =>
      Effect.sync(() => {
        calls.push(`${command} ${Array.join(args, ' ')}:${options?.cwd ?? ''}`)
      }),
    )

    const program = Effect.gen(function* () {
      yield* runBootstrap

      expect(calls).toEqual(['root', 'lefthook install:/repo'])
      const logs = yield* TestConsole.logLines
      expect(logs).toHaveLength(0)
    })

    return withCliServices(workspace, runner)(program)
  })

  it.effect('renders a failed hook installation as a UserError', () => {
    const failure = CommandExitNonZero.make({ command: 'lefthook install', exitCode: 2 })
    const workspace = makeWorkspace(Effect.succeed('/repo'))
    const runner = makeRunner(() => Effect.fail(failure))

    const program = Effect.gen(function* () {
      const error = yield* runBootstrap.pipe(Effect.flip)

      expect(CliError.isCliError(error)).toBe(true)
      if (!CliError.isCliError(error)) {
        return yield* Effect.die(new Error('expected CliError'))
      }

      expect(error._tag).toBe('UserError')
      expect(CliError.getUserMessage(error)).toContain(
        'Command (lefthook install) exited with code 2',
      )

      const errorLines = yield* TestConsole.errorLines
      const errors = Array.join(Array.map(errorLines, String), '\n')
      expect(errors).toContain('ERROR')
      expect(errors).toContain('Command (lefthook install) exited with code 2')
    })

    return withCliServices(workspace, runner)(program)
  })

  it.effect('does not install hooks when the root cannot be resolved', () => {
    let executed = false
    const failure = WorkspaceNotFound.make({
      from: '/repo',
      cause: new Error('boom'),
    })
    const root = Effect.fail(failure)
    const workspace = makeWorkspace(root)
    const runner = makeRunner(() =>
      Effect.sync(() => {
        executed = true
      }),
    )

    const program = Effect.gen(function* () {
      const error = yield* runBootstrap.pipe(Effect.flip)

      expect(executed).toBe(false)
      expect(CliError.isCliError(error)).toBe(true)
      if (!CliError.isCliError(error)) {
        return yield* Effect.die(new Error('expected CliError'))
      }

      expect(error._tag).toBe('UserError')
      expect(CliError.getUserMessage(error)).toContain(
        'Failed to resolve the workspace root from /repo',
      )
    })

    return withCliServices(workspace, runner)(program)
  })
})

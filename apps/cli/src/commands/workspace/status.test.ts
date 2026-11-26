import { expect, it } from '@effect/vitest'
import * as Array from 'effect/Array'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import * as TestConsole from 'effect/testing/TestConsole'

import { statusCommand } from '#/commands/workspace/status.ts'
import { Workspace, WorkspaceNotFound, WorkspaceStatus } from '#/services/workspace.ts'
import { CliTestLayer } from '#/test-support.ts'

const WorkspaceStatusJson = Schema.fromJsonString(WorkspaceStatus)
const WorkspaceStatusJsonPretty = Schema.fromJsonString(WorkspaceStatus, { space: 2 })

const runStatus = Command.runWith(statusCommand, { version: '0.1.0' })([])

it.layer(CliTestLayer, { buildPerTest: true })('workspace status command', (it) => {
  it.effect('prints the workspace status as JSON', () => {
    const expected = { root: '/repo', gitHooksInstalled: true }
    const workspace = Workspace.of({
      root: Effect.succeed('/repo'),
      status: Effect.succeed(expected),
    })

    return Effect.provideService(
      Effect.gen(function* () {
        yield* runStatus

        const logs = yield* TestConsole.logLines
        expect(logs).toHaveLength(1)

        const text = String(logs[0])
        const expectedText = yield* Schema.encodeEffect(WorkspaceStatusJsonPretty)(expected).pipe(
          Effect.orDie,
        )
        const output = yield* Schema.decodeEffect(WorkspaceStatusJson)(text).pipe(Effect.orDie)

        expect(text).toBe(expectedText)
        expect(output).toEqual(expected)
      }),
      Workspace,
      workspace,
    )
  })

  it.effect('renders a WorkspaceNotFound as a UserError', () => {
    const failure = WorkspaceNotFound.make({
      from: '/repo',
      cause: new Error('boom'),
    })
    const workspace = Workspace.of({
      root: Effect.succeed('/repo'),
      status: Effect.fail(failure),
    })

    return Effect.provideService(
      Effect.gen(function* () {
        const error = yield* runStatus.pipe(Effect.flip)

        expect(CliError.isCliError(error)).toBe(true)
        if (!CliError.isCliError(error)) {
          return yield* Effect.die(new Error('expected CliError'))
        }

        expect(error._tag).toBe('UserError')
        expect(CliError.getUserMessage(error)).toContain(
          'Failed to resolve the workspace root from /repo',
        )

        const errorLines = yield* TestConsole.errorLines
        const errors = Array.join(Array.map(errorLines, String), '\n')
        expect(errors).toContain('ERROR')
        expect(errors).toContain('Failed to resolve the workspace root from /repo')
      }),
      Workspace,
      workspace,
    )
  })
})

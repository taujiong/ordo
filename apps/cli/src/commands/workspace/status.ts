import * as Command from 'effect/cli/Command'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'

import { Workspace, WorkspaceStatus } from '#/services/workspace.ts'
import { toCliError } from '#/utils/error.ts'

const WorkspaceStatusJson = Schema.fromJsonString(WorkspaceStatus, { space: 2 })

export const statusCommand = Command.make('status', {}, () =>
  Effect.gen(function* () {
    const workspace = yield* Workspace
    const status = yield* workspace.status
    const output = yield* Schema.encodeEffect(WorkspaceStatusJson)(status).pipe(Effect.orDie)
    yield* Console.log(output)
  }).pipe(Effect.mapError(toCliError)),
).pipe(Command.withDescription('Show the current workspace state'))

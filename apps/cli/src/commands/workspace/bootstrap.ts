import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'

import { CommandRunner } from '#/services/command-runner.ts'
import { Workspace } from '#/services/workspace.ts'
import { toCliError } from '#/utils/error.ts'

export const bootstrapCommand = Command.make('bootstrap', {}, () =>
  Effect.gen(function* () {
    const workspace = yield* Workspace
    const runner = yield* CommandRunner

    const root = yield* workspace.root
    yield* runner.execute('lefthook', ['install'], { cwd: root })
  }).pipe(Effect.mapError(toCliError)),
).pipe(Command.withDescription('Initialize the workspace for development'))

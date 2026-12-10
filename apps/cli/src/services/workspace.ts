import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'
import * as String from 'effect/String'

import { CommandRunner } from '#/services/command-runner.ts'

export class WorkspaceNotFound extends Schema.TaggedError<WorkspaceNotFound, {}>()(
  'WorkspaceNotFound',
  {
    from: Schema.String,
    cause: Schema.ErrorInstance(),
  },
) {
  override get message() {
    return `Failed to resolve the workspace root from ${this.from}:\n  ${this.cause.message}`
  }
}

export interface WorkspaceApi {
  readonly root: Effect.Effect<string, WorkspaceNotFound>
  readonly configRoot: Effect.Effect<string, WorkspaceNotFound>
}

export class WorkspaceService extends Context.Service<WorkspaceService, WorkspaceApi>()(
  '@ordo/cli/services/workspace/WorkspaceService',
) {}

export const WorkspaceLive = Layer.effect(
  WorkspaceService,
  Effect.gen(function* () {
    const commandRunner = yield* CommandRunner
    const path = yield* Path.Path

    const resolveRoot = Effect.gen(function* () {
      const from = path.resolve('.')
      const result = yield* commandRunner
        .run('git', ['rev-parse', '--show-toplevel'], { throwOnExitNonZero: true })
        .pipe(Effect.mapError((cause) => WorkspaceNotFound.make({ from, cause })))

      const found = String.trimEnd(result.stdout)
      if (found === '') {
        return yield* WorkspaceNotFound.make({
          from,
          cause: new Error('git rev-parse --show-toplevel returned an empty path'),
        })
      }

      return found
    })

    // Resolve lazily and once so unrelated commands never spawn git.
    const root = yield* Effect.cached(resolveRoot)

    const configRoot = yield* Effect.cached(Effect.map(root, (found) => path.join(found, 'config')))

    return WorkspaceService.of({ root, configRoot })
  }),
)

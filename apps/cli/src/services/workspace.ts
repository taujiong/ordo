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

export class Workspace extends Context.Service<Workspace, WorkspaceApi>()(
  '@ordo/cli/services/workspace',
) {}

export const WorkspaceLive = Layer.effect(
  Workspace,
  Effect.gen(function* () {
    const runner = yield* CommandRunner
    const path = yield* Path.Path

    const resolveRoot = Effect.gen(function* () {
      const from = path.resolve('.')
      const result = yield* runner
        .run('git', ['rev-parse', '--show-toplevel'])
        .pipe(Effect.mapError((cause) => WorkspaceNotFound.make({ from, cause })))

      if (result.exitCode !== 0) {
        const detail = String.trimEnd(result.stderr)
        return yield* WorkspaceNotFound.make({
          from,
          cause: new Error(
            detail === ''
              ? `git rev-parse --show-toplevel exited with code ${result.exitCode}`
              : detail,
          ),
        })
      }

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

    return Workspace.of({ root, configRoot })
  }),
)

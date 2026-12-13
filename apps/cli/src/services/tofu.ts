import * as Array from 'effect/Array'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'
import * as String from 'effect/String'

import { tofuStageDefinitions } from '#/blueprints/tofu.ts'
import type { TofuStage } from '#/blueprints/tofu.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import { SecretService } from '#/services/secret.ts'
import { WorkspaceService } from '#/services/workspace.ts'

/** Commands that never read credentials from the environment. */
const credentialFreeCommands = new Set(['validate', 'fmt', 'version'])

const needsCredentials = (args: ReadonlyArray<string>): boolean => {
  const command = Option.getOrUndefined(Array.head(args))
  return (
    command !== undefined &&
    !String.startsWith('-')(command) &&
    !credentialFreeCommands.has(command) &&
    !(command === 'init' && Array.some(args, (arg) => arg === '-backend=false'))
  )
}

/** The OpenTofu invocation failed; `cause` carries the dependency failure. */
export class TofuInvocationError extends Schema.TaggedError<TofuInvocationError, {}>()(
  'TofuInvocationError',
  {
    stage: Schema.String,
    cause: Schema.ErrorInstance(),
  },
) {
  override get message() {
    return `Failed to run OpenTofu for the ${this.stage} stage:\n  ${this.cause.message}`
  }
}

export type TofuError = TofuInvocationError

export interface TofuApi {
  readonly invokeTofu: (
    stage: TofuStage,
    args: ReadonlyArray<string>,
  ) => Effect.Effect<void, TofuError>
}

export class TofuService extends Context.Service<TofuService, TofuApi>()(
  '@ordo/cli/services/tofu/TofuService',
) {}

export const TofuLive = Layer.effect(
  TofuService,
  Effect.gen(function* () {
    const workspaceService = yield* WorkspaceService
    const commandRunner = yield* CommandRunner
    const secretService = yield* SecretService
    const path = yield* Path.Path

    const invokeTofu = (
      stage: TofuStage,
      args: ReadonlyArray<string>,
    ): Effect.Effect<void, TofuError> =>
      Effect.gen(function* () {
        const useSecrets = needsCredentials(args)
        const locator = { kind: 'tofu', stage } as const

        if (useSecrets) {
          yield* secretService.ensure(
            Array.map(tofuStageDefinitions[stage].requiredSecrets, (key) => ({ locator, key })),
          )
        }

        const root = yield* workspaceService.root
        const secrets = useSecrets ? yield* secretService.decrypt(locator) : undefined

        yield* commandRunner.execute('tofu', args, {
          cwd: path.join(root, `opentofu/${stage}`),
          ...(secrets === undefined ? {} : { env: { ...secrets }, extendEnv: true }),
          stdin: 'inherit',
          stdout: 'inherit',
          stderr: 'inherit',
        })
      }).pipe(
        // Keep the service contract independent of the dependency errors that produced it.
        Effect.mapError((cause) => TofuInvocationError.make({ stage, cause })),
      )

    return TofuService.of({ invokeTofu })
  }),
)

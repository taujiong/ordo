import * as Array from 'effect/Array'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as String from 'effect/String'

import { tofuStageDefinitions } from '#/blueprints/tofu.ts'
import type { TofuStage } from '#/blueprints/tofu.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandExitNonZero, CommandRunError } from '#/services/command-runner.ts'
import { SecretService } from '#/services/secret.ts'
import type { SecretError } from '#/services/secret.ts'
import { WorkspaceService } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'

/** Workspace-relative sops file for a stage; also the id passed to `SecretService`. */
const stageSecretsId = (stage: TofuStage) => `tofu/${stage}.yaml`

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

export type TofuError = CommandExitNonZero | CommandRunError | WorkspaceNotFound | SecretError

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

    const invokeTofu = (stage: TofuStage, args: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const useSecrets = needsCredentials(args)

        if (useSecrets) {
          const entries = Array.map(tofuStageDefinitions[stage].requiredSecrets, (key) => ({
            requirement: { file: stageSecretsId(stage), key },
            context: { kind: 'tofu' as const, stage },
          }))

          yield* secretService.ensure(entries)
        }

        const root = yield* workspaceService.root
        const secrets = useSecrets
          ? yield* secretService.decrypt({ id: stageSecretsId(stage) })
          : undefined

        yield* commandRunner.execute('tofu', args, {
          cwd: path.join(root, `opentofu/${stage}`),
          ...(secrets === undefined ? {} : { env: { ...secrets }, extendEnv: true }),
          stdin: 'inherit',
          stdout: 'inherit',
          stderr: 'inherit',
        })
      })

    return TofuService.of({ invokeTofu })
  }),
)

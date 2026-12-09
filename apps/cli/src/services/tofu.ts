import * as Array from 'effect/Array'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as String from 'effect/String'

import { tofuSecretKeys } from '#/blueprints/secret.ts'
import type { TofuStage } from '#/blueprints/secret.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandExitNonZero, CommandRunError } from '#/services/command-runner.ts'
import { Secret } from '#/services/secret.ts'
import type { SecretError } from '#/services/secret.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'
import { ensureSecrets } from '#/utils/secret-ensure.ts'
import type { SecretEnsureError, SecretEnsureRequirements } from '#/utils/secret-ensure.ts'

export { TOFU_STAGES, type TofuStage } from '#/blueprints/secret.ts'

/** Workspace-relative sops file for a stage; also the id passed to `Secret`. */
const stageSecretsId = (stage: TofuStage) => `tofu/${stage}.yaml`

/** Commands that never read credentials from the environment. */
const credentialFreeCommands = new Set(['validate', 'fmt', 'version'])

/** An `init` that skips the remote backend never reads backend credentials. */
const disablesBackend = (args: ReadonlyArray<string>): boolean =>
  Array.some(args, (arg) => arg === '-backend=false')

const needsCredentials = (args: ReadonlyArray<string>): boolean => {
  const command = Option.getOrUndefined(Array.head(args))
  return (
    command !== undefined &&
    !String.startsWith('-')(command) &&
    !credentialFreeCommands.has(command) &&
    !(command === 'init' && disablesBackend(args))
  )
}

export type TofuError =
  | CommandExitNonZero
  | CommandRunError
  | WorkspaceNotFound
  | SecretError
  | SecretEnsureError

export interface TofuApi {
  readonly invokeTofu: (
    stage: TofuStage,
    args: ReadonlyArray<string>,
  ) => Effect.Effect<void, TofuError>
}

export class Tofu extends Context.Service<Tofu, TofuApi>()('@ordo/cli/services/tofu') {}

export const TofuLive = Layer.effect(
  Tofu,
  Effect.gen(function* () {
    const workspace = yield* Workspace
    const runner = yield* CommandRunner
    const secret = yield* Secret
    const path = yield* Path.Path
    const context = yield* Effect.context<SecretEnsureRequirements>()

    const invokeTofu = (stage: TofuStage, args: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const useSecrets = needsCredentials(args)

        if (useSecrets) {
          const entries = Array.map(tofuSecretKeys[stage], (key) => ({
            requirement: { file: stageSecretsId(stage), key },
            context: { kind: 'tofu' as const, stage },
          }))

          yield* ensureSecrets(entries).pipe(Effect.provide(context))
        }

        const root = yield* workspace.root
        const secrets = useSecrets
          ? yield* secret.decrypt({ id: stageSecretsId(stage) })
          : undefined

        yield* runner.execute('tofu', args, {
          cwd: path.join(root, `opentofu/${stage}`),
          ...(secrets === undefined ? {} : { env: { ...secrets }, extendEnv: true }),
          stdin: 'inherit',
          stdout: 'inherit',
          stderr: 'inherit',
        })
      })

    return Tofu.of({ invokeTofu })
  }),
)

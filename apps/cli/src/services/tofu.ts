import * as Array from 'effect/Array'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Stdio from 'effect/Stdio'
import * as String from 'effect/String'
import * as Terminal from 'effect/Terminal'

import { tofuSecretKeys } from '#/blueprints/secret.ts'
import type { TofuStage } from '#/blueprints/secret.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandExitNonZero, CommandRunError } from '#/services/command-runner.ts'
import { Secret } from '#/services/secret.ts'
import type { SecretError } from '#/services/secret.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'
import { ensureSecrets } from '#/utils/secret-ensure.ts'
import type { SecretEnsureError } from '#/utils/secret-ensure.ts'

export { TOFU_STAGES, type TofuStage } from '#/blueprints/secret.ts'

/** Logical id of the secret file injected into the matching OpenTofu stage. */
const stageSecretsId = (stage: TofuStage) => `tofu/${stage}`

/** Commands that never read credentials from the environment. */
const credentialFreeCommands = ['validate', 'fmt', 'version'] as const

const needsCredentials = (args: ReadonlyArray<string>): boolean => {
  const command = Option.getOrUndefined(Array.head(args))
  return (
    command !== undefined &&
    !String.startsWith('-')(command) &&
    !credentialFreeCommands.includes(command as (typeof credentialFreeCommands)[number])
  )
}

export type TofuError =
  | CommandExitNonZero
  | CommandRunError
  | WorkspaceNotFound
  | SecretError
  | SecretEnsureError

export interface TofuInvokeOptions {
  readonly injectSecrets?: boolean
  readonly checkSecrets?: boolean
}

export interface TofuApi {
  readonly invokeTofu: (
    stage: TofuStage,
    args: ReadonlyArray<string>,
    options?: TofuInvokeOptions,
  ) => Effect.Effect<void, TofuError>
}

export class Tofu extends Context.Service<Tofu, TofuApi>()('@ordo/cli/services/tofu') {}

export const TofuLive = Layer.effect(
  Tofu,
  Effect.gen(function* () {
    const workspace = yield* Workspace
    const runner = yield* CommandRunner
    const secret = yield* Secret
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const terminal = yield* Terminal.Terminal
    const stdio = yield* Stdio.Stdio

    const invokeTofu = (
      stage: TofuStage,
      args: ReadonlyArray<string>,
      options?: TofuInvokeOptions,
    ) =>
      Effect.gen(function* () {
        const injectSecrets = options?.injectSecrets ?? true
        const checkSecrets = options?.checkSecrets ?? true

        if (injectSecrets && checkSecrets && needsCredentials(args)) {
          const entries = Array.map(tofuSecretKeys[stage], (key) => ({
            requirement: { file: `tofu/${stage}.yaml`, key },
            context: { kind: 'tofu' as const, stage },
          }))

          yield* ensureSecrets(entries).pipe(
            Effect.provideService(Secret, secret),
            Effect.provideService(Workspace, workspace),
            Effect.provideService(CommandRunner, runner),
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
            Effect.provideService(Terminal.Terminal, terminal),
            Effect.provideService(Stdio.Stdio, stdio),
          )
        }

        const root = yield* workspace.root
        const secrets = injectSecrets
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

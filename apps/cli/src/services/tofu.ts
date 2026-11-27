import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'

import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandExitNonZero, CommandRunError } from '#/services/command-runner.ts'
import { Secret } from '#/services/secret.ts'
import type { SecretError } from '#/services/secret.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'

export const TOFU_STAGES = ['foundation', 'platform'] as const

export type TofuStage = (typeof TOFU_STAGES)[number]

/** Workspace-relative path to the environment injected into every OpenTofu run. */
export const providerSecretsPath = 'config/secrets/providers/opentofu.yaml'

export type TofuError = CommandExitNonZero | CommandRunError | WorkspaceNotFound | SecretError

export interface TofuInvokeOptions {
  readonly injectSecrets?: boolean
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
    const path = yield* Path.Path

    const invokeTofu = (
      stage: TofuStage,
      args: ReadonlyArray<string>,
      options?: TofuInvokeOptions,
    ) =>
      Effect.gen(function* () {
        const root = yield* workspace.root
        const secrets =
          (options?.injectSecrets ?? true)
            ? yield* secret.decrypt({
                file: path.join(root, providerSecretsPath),
              })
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

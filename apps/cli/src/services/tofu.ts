import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'

import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandExitNonZero, CommandRunError } from '#/services/command-runner.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'

export const TOFU_STAGES = ['foundation'] as const

export type TofuStage = (typeof TOFU_STAGES)[number]

export type TofuError = CommandExitNonZero | CommandRunError | WorkspaceNotFound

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
    const path = yield* Path.Path

    const invokeTofu = (stage: TofuStage, args: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const root = yield* workspace.root
        yield* runner.execute('tofu', args, {
          cwd: path.join(root, `opentofu/${stage}`),
          stdin: 'inherit',
          stdout: 'inherit',
          stderr: 'inherit',
        })
      })

    return Tofu.of({ invokeTofu })
  }),
)

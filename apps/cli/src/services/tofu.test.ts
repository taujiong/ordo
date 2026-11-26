import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'

import { CommandExitNonZero, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { Tofu, TofuLive, TOFU_STAGES } from '#/services/tofu.ts'
import type { TofuStage } from '#/services/tofu.ts'
import { Workspace, WorkspaceNotFound } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'
import { makeRunner, makeWorkspace } from '#/test-support.ts'
import type { RunnerCall } from '#/test-support.ts'

const makeTofuLayer = (workspace: WorkspaceApi, runner: CommandRunnerApi) =>
  TofuLive.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(Workspace, workspace),
        Layer.succeed(CommandRunner, runner),
        Path.layer,
      ),
    ),
  )

const invokeTofu = (
  workspace: WorkspaceApi,
  runner: CommandRunnerApi,
  stage: TofuStage,
  args: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const tofu = yield* Tofu
    yield* tofu.invokeTofu(stage, args)
    // This test layer has no scoped resources, so building it per invocation is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
  }).pipe(Effect.provide(makeTofuLayer(workspace, runner)))

const recordingRunner = (calls: RunnerCall[]) =>
  makeRunner((command, args, options) =>
    Effect.sync(() => {
      calls.push({ command, args, options })
    }),
  )

const failingRunner = () => makeRunner(() => Effect.die('unused'))

it('registers the foundation stage', () => {
  expect(TOFU_STAGES).toEqual(['foundation'])
})

it.effect('runs tofu in the stage directory', () => {
  const calls: RunnerCall[] = []
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = recordingRunner(calls)

  return Effect.gen(function* () {
    yield* invokeTofu(workspace, runner, 'foundation', ['plan'])

    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      command: 'tofu',
      args: ['plan'],
      options: {
        cwd: '/repo/opentofu/foundation',
        stdin: 'inherit',
        stdout: 'inherit',
        stderr: 'inherit',
      },
    })
    expect(calls[0]?.options?.env).toBeUndefined()
  })
})

it.effect('propagates a workspace resolution failure', () => {
  const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })
  const workspace = Effect.fail(failure).pipe(makeWorkspace)
  const runner = failingRunner()

  return Effect.gen(function* () {
    const error = yield* invokeTofu(workspace, runner, 'foundation', ['plan']).pipe(Effect.flip)

    expect(error).toBe(failure)
  })
})

it.effect('propagates a failed tofu invocation', () => {
  const failure = CommandExitNonZero.make({ command: 'tofu plan', exitCode: 2 })
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = makeRunner(() => Effect.fail(failure))

  return Effect.gen(function* () {
    const error = yield* invokeTofu(workspace, runner, 'foundation', ['plan']).pipe(Effect.flip)

    expect(error).toBe(failure)
  })
})

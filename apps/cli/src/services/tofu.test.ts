import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'

import { CommandExitNonZero, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { Secret, SecretDecryptError } from '#/services/secret.ts'
import type { SecretApi, SecretDecryptOptions } from '#/services/secret.ts'
import { Tofu, TofuLive, TOFU_STAGES } from '#/services/tofu.ts'
import type { TofuInvokeOptions, TofuStage } from '#/services/tofu.ts'
import { Workspace, WorkspaceNotFound } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'
import { makeRunner, makeSecret, makeWorkspace } from '#/test-support.ts'
import type { RunnerCall } from '#/test-support.ts'

const makeTofuLayer = (workspace: WorkspaceApi, runner: CommandRunnerApi, secret: SecretApi) =>
  TofuLive.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(Workspace, workspace),
        Layer.succeed(CommandRunner, runner),
        Layer.succeed(Secret, secret),
        Path.layer,
      ),
    ),
  )

const invokeTofu = (
  workspace: WorkspaceApi,
  runner: CommandRunnerApi,
  secret: SecretApi,
  stage: TofuStage,
  args: ReadonlyArray<string>,
  options?: TofuInvokeOptions,
) =>
  Effect.gen(function* () {
    const tofu = yield* Tofu
    yield* tofu.invokeTofu(stage, args, options)
    // This test layer has no scoped resources, so building it per invocation is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
  }).pipe(Effect.provide(makeTofuLayer(workspace, runner, secret)))

const recordingRunner = (calls: RunnerCall[]) =>
  makeRunner((command, args, options) =>
    Effect.sync(() => {
      calls.push({ command, args, options })
    }),
  )

const secrets = {
  AWS_ACCESS_KEY_ID: 'access-key',
  AWS_ENDPOINT_URL_S3: 'https://account.r2.cloudflarestorage.com',
} as const

const recordingSecret = (calls: SecretDecryptOptions[]) =>
  makeSecret((options) =>
    Effect.sync(() => {
      calls.push(options)
      return secrets
    }),
  )

it('registers the foundation and platform stages', () => {
  expect(TOFU_STAGES).toEqual(['foundation', 'platform'])
})

it.effect('runs tofu in the stage directory with decrypted secrets', () => {
  const calls: RunnerCall[] = []
  const secretCalls: SecretDecryptOptions[] = []
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = recordingRunner(calls)
  const secret = recordingSecret(secretCalls)

  return Effect.gen(function* () {
    yield* invokeTofu(workspace, runner, secret, 'foundation', ['plan'])

    expect(secretCalls).toEqual([
      {
        id: 'tofu/foundation',
      },
    ])
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      command: 'tofu',
      args: ['plan'],
      options: {
        cwd: '/repo/opentofu/foundation',
        env: secrets,
        extendEnv: true,
        stdin: 'inherit',
        stdout: 'inherit',
        stderr: 'inherit',
      },
    })
  })
})

it.effect('decrypts the secret file of the invoked stage', () => {
  const calls: RunnerCall[] = []
  const secretCalls: SecretDecryptOptions[] = []
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = recordingRunner(calls)
  const secret = recordingSecret(secretCalls)

  return Effect.gen(function* () {
    yield* invokeTofu(workspace, runner, secret, 'platform', ['plan'])

    expect(secretCalls).toEqual([{ id: 'tofu/platform' }])
    expect(calls[0]?.options?.cwd).toBe('/repo/opentofu/platform')
  })
})

it.effect('skips decryption when injectSecrets is false', () => {
  const calls: RunnerCall[] = []
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = recordingRunner(calls)
  const secret = makeSecret(() => Effect.die('secrets must not be read'))

  return Effect.gen(function* () {
    yield* invokeTofu(workspace, runner, secret, 'foundation', ['init', '-backend=false'], {
      injectSecrets: false,
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.options?.env).toBeUndefined()
    expect(calls[0]?.options?.extendEnv).toBeUndefined()
  })
})

it.effect('propagates a workspace resolution failure', () => {
  const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })
  const workspace = Effect.fail(failure).pipe(makeWorkspace)
  const runner = makeRunner(() => Effect.die('unused'))
  const secret = makeSecret(() => Effect.die('unused'))

  return Effect.gen(function* () {
    const error = yield* invokeTofu(workspace, runner, secret, 'foundation', ['plan']).pipe(
      Effect.flip,
    )

    expect(error).toBe(failure)
  })
})

it.effect('propagates a failed tofu invocation', () => {
  const failure = CommandExitNonZero.make({ command: 'tofu plan', exitCode: 2 })
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = makeRunner(() => Effect.fail(failure))
  const secret = recordingSecret([])

  return Effect.gen(function* () {
    const error = yield* invokeTofu(workspace, runner, secret, 'foundation', ['plan']).pipe(
      Effect.flip,
    )

    expect(error).toBe(failure)
  })
})

it.effect('propagates a failed secret decryption', () => {
  const failure = SecretDecryptError.make({
    file: '/repo/config/secrets/tofu/foundation.yaml',
    config: '/repo/config/.sops.yaml',
    exitCode: 1,
    stderr: 'no identity matched',
  })
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = makeRunner(() => Effect.die('unused'))
  const secret = makeSecret(() => Effect.fail(failure))

  return Effect.gen(function* () {
    const error = yield* invokeTofu(workspace, runner, secret, 'foundation', ['plan']).pipe(
      Effect.flip,
    )

    expect(error).toBe(failure)
  })
})

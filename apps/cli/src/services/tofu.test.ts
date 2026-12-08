import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as Stdio from 'effect/Stdio'
import * as Terminal from 'effect/Terminal'

import { tofuSecretKeys } from '#/blueprints/secret.ts'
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

const testTerminal = Terminal.make({
  columns: Effect.succeed(80),
  rows: Effect.succeed(24),
  size: Effect.die('unused'),
  readInput: Effect.die('unused'),
  readLine: Effect.die('unused'),
  display: () => Effect.void,
})

const stageValues = (stage: TofuStage): Readonly<Record<string, string>> =>
  Object.fromEntries(tofuSecretKeys[stage].map((key) => [key, `value-${key}`]))

const makeTofuLayer = (
  workspace: WorkspaceApi,
  runner: CommandRunnerApi,
  secret: SecretApi,
  options: { readonly fileExists?: boolean } = {},
) =>
  TofuLive.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(Workspace, workspace),
        Layer.succeed(CommandRunner, runner),
        Layer.succeed(Secret, secret),
        FileSystem.layerNoop({
          exists: () => Effect.succeed(options.fileExists ?? true),
        }),
        Path.layer,
        Layer.succeed(Terminal.Terminal, testTerminal),
        Stdio.layerTest({ stdinIsTerminal: Effect.succeed(false) }),
      ),
    ),
  )

const invokeTofu = (
  workspace: WorkspaceApi,
  runner: CommandRunnerApi,
  secret: SecretApi,
  stage: TofuStage,
  args: ReadonlyArray<string>,
  options?: TofuInvokeOptions & { readonly fileExists?: boolean },
) =>
  Effect.gen(function* () {
    const tofu = yield* Tofu
    yield* tofu.invokeTofu(stage, args, options)
  }).pipe(
    // This test layer has no scoped resources, so building it per invocation is safe.
    Effect.provide(
      makeTofuLayer(workspace, runner, secret, { fileExists: options?.fileExists ?? true }),
    ),
  )

const recordingRunner = (calls: RunnerCall[]) =>
  makeRunner((command, args, options) =>
    Effect.sync(() => {
      calls.push({ command, args, options })
    }),
  )

const recordingSecret = (
  stage: TofuStage,
  calls: SecretDecryptOptions[],
  values: Readonly<Record<string, string>> = stageValues(stage),
) =>
  makeSecret((options) =>
    Effect.sync(() => {
      calls.push(options)
      return values
    }),
  )

it('registers the foundation and platform stages', () => {
  expect(TOFU_STAGES).toEqual(['foundation', 'platform'])
})

it.effect('checks and injects the stage secrets for plan', () => {
  const calls: RunnerCall[] = []
  const secretCalls: SecretDecryptOptions[] = []
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = recordingRunner(calls)
  const secret = recordingSecret('foundation', secretCalls)

  return Effect.gen(function* () {
    yield* invokeTofu(workspace, runner, secret, 'foundation', ['plan'])

    expect(secretCalls).toEqual([{ id: 'tofu/foundation.yaml' }, { id: 'tofu/foundation' }])
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      command: 'tofu',
      args: ['plan'],
      options: {
        cwd: '/repo/opentofu/foundation',
        env: stageValues('foundation'),
        extendEnv: true,
        stdin: 'inherit',
        stdout: 'inherit',
        stderr: 'inherit',
      },
    })
  })
})

it.effect('injects the secret file of the invoked stage', () => {
  const calls: RunnerCall[] = []
  const secretCalls: SecretDecryptOptions[] = []
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = recordingRunner(calls)
  const secret = recordingSecret('platform', secretCalls)

  return Effect.gen(function* () {
    yield* invokeTofu(workspace, runner, secret, 'platform', ['apply'])

    expect(secretCalls).toEqual([{ id: 'tofu/platform.yaml' }, { id: 'tofu/platform' }])
    expect(calls[0]?.options?.cwd).toBe('/repo/opentofu/platform')
  })
})

it.effect('skips the secret check with checkSecrets false but still injects', () => {
  const calls: RunnerCall[] = []
  const secretCalls: SecretDecryptOptions[] = []
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = recordingRunner(calls)
  const secret = recordingSecret('foundation', secretCalls)

  return Effect.gen(function* () {
    yield* invokeTofu(workspace, runner, secret, 'foundation', ['plan'], {
      checkSecrets: false,
    })

    expect(secretCalls).toEqual([{ id: 'tofu/foundation' }])
    expect(calls).toHaveLength(1)
  })
})

for (const args of [['validate'], ['fmt'], ['version'], ['--help'], []] as const) {
  it.effect(`skips the secret check for "${args.join(' ')}"`, () => {
    const calls: RunnerCall[] = []
    const secretCalls: SecretDecryptOptions[] = []
    const workspace = makeWorkspace(Effect.succeed('/repo'))
    const runner = recordingRunner(calls)
    const secret = recordingSecret('foundation', secretCalls)

    return Effect.gen(function* () {
      yield* invokeTofu(workspace, runner, secret, 'foundation', args, { fileExists: false })

      expect(secretCalls).toEqual([{ id: 'tofu/foundation' }])
      expect(calls).toHaveLength(1)
    })
  })
}

for (const command of ['apply', 'destroy', 'init', 'state', 'output'] as const) {
  it.effect(`checks secrets before ${command}`, () => {
    const calls: RunnerCall[] = []
    const secretCalls: SecretDecryptOptions[] = []
    const workspace = makeWorkspace(Effect.succeed('/repo'))
    const runner = recordingRunner(calls)
    const secret = recordingSecret('foundation', secretCalls)

    return Effect.gen(function* () {
      const error = yield* invokeTofu(workspace, runner, secret, 'foundation', [command], {
        fileExists: false,
      }).pipe(Effect.flip)

      expect(error._tag).toBe('MissingSecretsError')
      expect(secretCalls).toEqual([])
      expect(calls).toEqual([])
    })
  })
}

it.effect('skips both the check and injection when injectSecrets is false', () => {
  const calls: RunnerCall[] = []
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = recordingRunner(calls)
  const secret = makeSecret(() => Effect.die('secrets must not be read'))

  return Effect.gen(function* () {
    yield* invokeTofu(workspace, runner, secret, 'foundation', ['init', '-backend=false'], {
      injectSecrets: false,
      fileExists: false,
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
  const secret = recordingSecret('foundation', [])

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
    const error = yield* invokeTofu(workspace, runner, secret, 'foundation', ['validate']).pipe(
      Effect.flip,
    )

    expect(error).toBe(failure)
  })
})

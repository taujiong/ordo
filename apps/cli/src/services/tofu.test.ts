import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'

import { TOFU_STAGES, tofuStageDefinitions } from '#/blueprints/tofu.ts'
import type { TofuStage } from '#/blueprints/tofu.ts'
import { CommandExitNonZero, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { MissingSecretsError, SecretService } from '#/services/secret.ts'
import type { SecretApi, SecretDecryptOptions, SecretEnsureEntry } from '#/services/secret.ts'
import { TofuLive, TofuService } from '#/services/tofu.ts'
import { WorkspaceNotFound, WorkspaceService } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'
import { makeRunner, makeSecret, makeWorkspace } from '#/test-support.ts'
import type { RunnerCall } from '#/test-support.ts'

const stageValues = (stage: TofuStage): Readonly<Record<string, string>> =>
  Object.fromEntries(
    tofuStageDefinitions[stage].requiredSecrets.map((key) => [key, `value-${key}`]),
  )

const stageEntries = (stage: TofuStage): ReadonlyArray<SecretEnsureEntry> =>
  tofuStageDefinitions[stage].requiredSecrets.map((key) => ({
    requirement: { file: `tofu/${stage}.yaml`, key },
    context: { kind: 'tofu', stage },
  }))

const makeTofuLayer = (workspace: WorkspaceApi, runner: CommandRunnerApi, secret: SecretApi) =>
  TofuLive.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(WorkspaceService, workspace),
        Layer.succeed(CommandRunner, runner),
        Layer.succeed(SecretService, secret),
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
) =>
  Effect.gen(function* () {
    const tofuService = yield* TofuService
    yield* tofuService.invokeTofu(stage, args)
  }).pipe(
    // This test layer has no scoped resources, so building it per invocation is safe.
    Effect.provide(makeTofuLayer(workspace, runner, secret)),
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
  options: {
    readonly values?: Readonly<Record<string, string>>
    readonly missing?: boolean
    readonly ensureCalls?: Array<ReadonlyArray<SecretEnsureEntry>>
  } = {},
) =>
  makeSecret(
    (decryptOptions) =>
      Effect.sync(() => {
        calls.push(decryptOptions)
        return options.values ?? stageValues(stage)
      }),
    () => Effect.die('SecretService.set must not run'),
    (entries) => {
      options.ensureCalls?.push(entries)

      return options.missing === true
        ? Effect.fail(
            MissingSecretsError.make({
              items: [{ file: `tofu/${stage}.yaml`, key: 'AWS_ACCESS_KEY_ID' }],
            }),
          )
        : Effect.void
    },
  )

it('registers the foundation and platform stages', () => {
  expect(TOFU_STAGES).toEqual(['foundation', 'platform'])
})

it.effect('ensures and injects the stage secrets for plan', () => {
  const calls: RunnerCall[] = []
  const secretCalls: SecretDecryptOptions[] = []
  const ensureCalls: Array<ReadonlyArray<SecretEnsureEntry>> = []
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = recordingRunner(calls)
  const secret = recordingSecret('foundation', secretCalls, { ensureCalls })

  return Effect.gen(function* () {
    yield* invokeTofu(workspace, runner, secret, 'foundation', ['plan'])

    expect(ensureCalls).toEqual([stageEntries('foundation')])
    expect(secretCalls).toEqual([{ id: 'tofu/foundation.yaml' }])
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

    expect(secretCalls).toEqual([{ id: 'tofu/platform.yaml' }])
    expect(calls[0]?.options?.cwd).toBe('/repo/opentofu/platform')
  })
})

for (const args of [
  ['validate'],
  ['fmt'],
  ['version'],
  ['init', '-input=false', '-backend=false'],
  ['--help'],
  [],
] as const) {
  it.effect(`handles no secrets for "${args.join(' ')}"`, () => {
    const calls: RunnerCall[] = []
    const secretCalls: SecretDecryptOptions[] = []
    const workspace = makeWorkspace(Effect.succeed('/repo'))
    const runner = recordingRunner(calls)
    const secret = recordingSecret('foundation', secretCalls)

    return Effect.gen(function* () {
      yield* invokeTofu(workspace, runner, secret, 'foundation', args)

      expect(secretCalls).toEqual([])
      expect(calls).toHaveLength(1)
      expect(calls[0]?.options?.env).toBeUndefined()
      expect(calls[0]?.options?.extendEnv).toBeUndefined()
    })
  })
}

for (const command of ['apply', 'destroy', 'init', 'state', 'output'] as const) {
  it.effect(`checks secrets before ${command}`, () => {
    const calls: RunnerCall[] = []
    const secretCalls: SecretDecryptOptions[] = []
    const workspace = makeWorkspace(Effect.succeed('/repo'))
    const runner = recordingRunner(calls)
    const secret = recordingSecret('foundation', secretCalls, { missing: true })

    return Effect.gen(function* () {
      const error = yield* invokeTofu(workspace, runner, secret, 'foundation', [command]).pipe(
        Effect.flip,
      )

      expect(error._tag).toBe('MissingSecretsError')
      expect(secretCalls).toEqual([])
      expect(calls).toEqual([])
    })
  })
}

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
  const failure = CommandExitNonZero.make({
    command: 'sops --config /repo/config/.sops.yaml decrypt',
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

import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'

import { CommandRunError, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi, CommandRunResult } from '#/services/command-runner.ts'
import { Secret, SecretLive } from '#/services/secret.ts'
import { Workspace, WorkspaceNotFound } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'
import { makeRunnerRun, makeWorkspace } from '#/test-support.ts'
import type { RunnerCall } from '#/test-support.ts'

const file = '/repo/config/secrets/providers/opentofu.yaml'
const config = '/repo/config/.sops.yaml'
const parseReason = 'expected a flat JSON object with string values'

const decrypt = (
  runner: CommandRunnerApi,
  workspace: WorkspaceApi = makeWorkspace(Effect.succeed('/repo')),
) =>
  Effect.gen(function* () {
    const secret = yield* Secret
    return yield* secret.decrypt({ file })
  }).pipe(
    // This test layer has no scoped resources, so building it per invocation is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(
      SecretLive.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(CommandRunner, runner),
            Layer.succeed(Workspace, workspace),
            Path.layer,
          ),
        ),
      ),
    ),
  )

const recordingRunner = (calls: RunnerCall[], result: CommandRunResult) =>
  makeRunnerRun((command, args, options) =>
    Effect.sync(() => {
      calls.push({ command, args, options })
      return result
    }),
  )

it.effect('decrypts with the fixed workspace config and returns the string map', () => {
  const calls: RunnerCall[] = []
  const runner = recordingRunner(calls, {
    exitCode: 0,
    stdout: '{"AWS_ACCESS_KEY_ID":"access-key","AWS_ENDPOINT_URL_S3":"https://example"}',
    stderr: '',
  })

  return Effect.gen(function* () {
    const secrets = yield* decrypt(runner)

    expect(secrets).toEqual({
      AWS_ACCESS_KEY_ID: 'access-key',
      AWS_ENDPOINT_URL_S3: 'https://example',
    })
    expect(calls).toEqual([
      {
        command: 'sops',
        args: ['--config', config, 'decrypt', '--output-type', 'json', file],
        options: undefined,
      },
    ])
  })
})

it.effect('fails on a non-zero sops exit without leaking stdout', () => {
  const runner = recordingRunner([], {
    exitCode: 2,
    stdout: '{"SECRET":"do-not-leak"}',
    stderr: 'age: no identity matched',
  })

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretDecryptError')
    if (error._tag !== 'SecretDecryptError') return
    expect(error.exitCode).toBe(2)
    expect(error.message).toContain('age: no identity matched')
    expect(error.message).not.toContain('do-not-leak')
  })
})

it.effect('omits an empty sops stderr from the error message', () => {
  const runner = recordingRunner([], { exitCode: 1, stdout: '', stderr: '  ' })

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretDecryptError')
    if (error._tag !== 'SecretDecryptError') return
    expect(error.message).toBe(
      `Failed to decrypt ${file} with ${config}:\n  sops exited with code 1`,
    )
  })
})

it.effect('rejects invalid JSON without leaking the output', () => {
  const runner = recordingRunner([], {
    exitCode: 0,
    stdout: 'not json {"SECRET":"do-not-leak"}',
    stderr: '',
  })

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretParseError')
    if (error._tag !== 'SecretParseError') return
    expect(error.reason).toBe(parseReason)
    expect(error.message).not.toContain('do-not-leak')
    expect(error.message).not.toContain('not json')
  })
})

it.effect('rejects a JSON array', () => {
  const runner = recordingRunner([], { exitCode: 0, stdout: '[]', stderr: '' })

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretParseError')
    if (error._tag !== 'SecretParseError') return
    expect(error.reason).toBe(parseReason)
  })
})

it.effect('rejects a JSON null document', () => {
  const runner = recordingRunner([], { exitCode: 0, stdout: 'null', stderr: '' })

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretParseError')
    if (error._tag !== 'SecretParseError') return
    expect(error.reason).toBe(parseReason)
  })
})

it.effect('rejects non-string values without leaking them', () => {
  const runner = recordingRunner([], {
    exitCode: 0,
    stdout: '{"OK":"yes","PORT":8080,"ENABLED":true}',
    stderr: '',
  })

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretParseError')
    if (error._tag !== 'SecretParseError') return
    expect(error.reason).toBe(parseReason)
    expect(error.message).not.toContain('8080')
  })
})

it.effect('propagates a sops spawn failure', () => {
  const failure = CommandRunError.make({
    command: 'sops --config /repo/config/.sops.yaml decrypt',
    cause: new Error('spawn failed'),
  })
  const runner = makeRunnerRun(() => Effect.fail(failure))

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error).toBe(failure)
  })
})

it.effect('propagates a workspace resolution failure', () => {
  const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })
  const workspace = Effect.fail(failure).pipe(makeWorkspace)
  const runner = makeRunnerRun(() => Effect.die('unused'))

  return Effect.gen(function* () {
    const error = yield* decrypt(runner, workspace).pipe(Effect.flip)

    expect(error).toBe(failure)
  })
})

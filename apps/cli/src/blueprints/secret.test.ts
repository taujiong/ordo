import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as Stdio from 'effect/Stdio'
import * as Stream from 'effect/Stream'
import * as Terminal from 'effect/Terminal'
import * as TestConsole from 'effect/testing/TestConsole'

import {
  defaultSecretGenerator,
  secretDefinitions,
  vaultwardenAdminTokenGenerator,
} from '#/blueprints/secret.ts'
import type { SecretLocator } from '#/blueprints/secret.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi, CommandRunOptions } from '#/services/command-runner.ts'
import { PromptLive, PromptService } from '#/services/prompt.ts'
import type { PromptApi, PromptTextOptions } from '#/services/prompt.ts'
import { makeRunnerRun, scriptedTerminal } from '#/test-support.ts'

const hostLocator: SecretLocator = { kind: 'host', key: 'intel-nixos' }
const userLocator: SecretLocator = { kind: 'user', key: 'alice' }
const tofuLocator: SecretLocator = { kind: 'tofu', key: 'foundation' }
const vaultwardenSecret = {
  description: 'Vaultwarden admin token (Argon2id PHC hash)',
  redact: true,
} as const
const vaultwardenPhc = '$argon2id$v=19$m=65540,t=3,p=4$c2FsdA$aGFzaA'

const runWithPrompt =
  (result: string, calls: Array<PromptTextOptions> = []) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) => {
    const prompt: PromptApi = {
      isInteractive: Effect.succeed(true),
      text: (options) =>
        Effect.sync(() => {
          calls.push(options)
          return result
        }),
    }

    return program.pipe(Effect.provideService(PromptService, prompt))
  }

const runVaultwardenGenerator = (
  terminal: Terminal.Terminal,
  runner: CommandRunnerApi = makeRunnerRun(() => Effect.die('unused')),
) =>
  vaultwardenAdminTokenGenerator(vaultwardenSecret, hostLocator).pipe(
    // This test layer has no scoped resources, so building it per invocation is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(
      Layer.mergeAll(
        PromptLive.pipe(
          Layer.provide(
            Layer.mergeAll(
              FileSystem.layerNoop({}),
              Path.layer,
              Layer.succeed(Terminal.Terminal, terminal),
              Stdio.layerTest({ stdinIsTerminal: Effect.succeed(true) }),
            ),
          ),
        ),
        Layer.succeed(CommandRunner, runner),
      ),
    ),
  )

const readStdin = (input: CommandRunOptions['stdin']): Effect.Effect<string> =>
  input === undefined
    ? Effect.succeed('')
    : typeof input === 'string'
      ? Effect.succeed(input)
      : Stream.mkString(Stream.decodeText(input as Stream.Stream<Uint8Array>))

it('gives every definition a non-empty description', () => {
  for (const [key, definition] of Object.entries(secretDefinitions)) {
    expect(definition.description, key).not.toBe('')
    expect(typeof definition.redact, key).toBe('boolean')
  }
})

it('keeps one canonical definition per secret', () => {
  expect('cloudflare_api_token' in secretDefinitions).toBe(true)
  expect('CLOUDFLARE_API_TOKEN' in secretDefinitions).toBe(false)
})

it('registers the vaultwarden generator', () => {
  expect(secretDefinitions.vaultwarden_admin_token.generator).toBe(
    vaultwardenAdminTokenGenerator,
  )
})

it.effect('formats prompt messages for each locator and respects redaction', () =>
  Effect.gen(function* () {
    const calls: PromptTextOptions[] = []
    const secret = secretDefinitions.smtp_password

    yield* defaultSecretGenerator(secret, hostLocator).pipe(runWithPrompt('value', calls))
    yield* defaultSecretGenerator(secret, userLocator).pipe(runWithPrompt('value', calls))
    yield* defaultSecretGenerator(secret, tofuLocator).pipe(runWithPrompt('value', calls))
    yield* defaultSecretGenerator(
      secretDefinitions.aws_access_key_id,
      hostLocator,
    ).pipe(runWithPrompt('value', calls))

    expect(calls.map((call) => call.message)).toEqual([
      'SMTP password for host intel-nixos',
      'SMTP password for user alice',
      'SMTP password for the foundation stage',
      'AWS access key ID for host intel-nixos',
    ])
    expect(calls.map((call) => call.redact)).toEqual([true, true, true, false])
  }),
)

it.effect('validates a default prompt with a non-empty value', () =>
  Effect.gen(function* () {
    const calls: PromptTextOptions[] = []
    const secret = secretDefinitions.smtp_password
    const value = yield* defaultSecretGenerator(secret, hostLocator).pipe(
      runWithPrompt('value', calls),
    )

    expect(value).toBe('value')
    const validate = calls[0]?.validate
    expect(validate).toBeDefined()
    if (validate === undefined) return
    const emptyError = yield* Effect.flip(validate(''))
    expect(emptyError).toBe('A value is required')
    expect(yield* validate('filled')).toBe('filled')
  }),
)

it.effect('confirms the restic password prompt', () =>
  Effect.gen(function* () {
    const calls: PromptTextOptions[] = []
    const definition = secretDefinitions.restic_password
    const generator = definition.generator
    const value = yield* generator(definition, hostLocator).pipe(
      runWithPrompt('restic-password', calls),
    )

    expect(value).toBe('restic-password')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      message: 'Restic repository password for host intel-nixos',
      redact: true,
      confirm: true,
    })
  }),
)

it.effect('hashes a confirmed Vaultwarden password with the official preset', () =>
  Effect.gen(function* () {
    const terminal = yield* scriptedTerminal(['admin-password', 'admin-password'])
    const calls: Array<{
      readonly command: string
      readonly args: ReadonlyArray<string>
      readonly input: string
    }> = []
    const runner = makeRunnerRun((command, args, options) =>
      Effect.gen(function* () {
        const input = yield* readStdin(options?.stdin)
        calls.push({ command, args, input })
        return { exitCode: 0, stdout: `${vaultwardenPhc}\n`, stderr: '' }
      }),
    )
    const value = yield* runVaultwardenGenerator(terminal, runner)

    expect(value).toBe(vaultwardenPhc)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.command).toBe('nix')
    expect(calls[0]?.input).toBe('admin-password')
    expect(calls[0]?.args.slice(0, 5)).toEqual([
      'shell',
      'nixpkgs#libargon2',
      '-c',
      'argon2',
      expect.stringMatching(/^[A-Za-z0-9+/]{43}=$/),
    ])
    expect(calls[0]?.args.slice(5)).toEqual([
      '-e',
      '-id',
      '-k',
      '65540',
      '-t',
      '3',
      '-p',
      '4',
      '-l',
      '32',
    ])
    expect(calls[0]?.args.join(' ')).not.toContain('admin-password')
    const logs = yield* TestConsole.logLines
    expect(logs.join('\n')).not.toContain('admin-password')
    expect(logs.join('\n')).not.toContain(vaultwardenPhc)
  }),
)

it.effect('fails when argon2 exits non-zero', () =>
  Effect.gen(function* () {
    const terminal = yield* scriptedTerminal(['valid-password', 'valid-password'])
    const runner = makeRunnerRun(() => Effect.succeed({ exitCode: 1, stdout: '', stderr: 'boom' }))
    const error = yield* runVaultwardenGenerator(terminal, runner).pipe(Effect.flip)

    expect(error._tag).toBe('CommandExitNonZero')
    if (error._tag !== 'CommandExitNonZero') return
    expect(error.message).toContain('boom')
  }),
)

it.effect('rejects output that is not a Vaultwarden PHC string', () =>
  Effect.gen(function* () {
    const terminal = yield* scriptedTerminal(['valid-password', 'valid-password'])
    const runner = makeRunnerRun(() =>
      Effect.succeed({ exitCode: 0, stdout: 'not-a-hash\n', stderr: '' }),
    )
    const error = yield* runVaultwardenGenerator(terminal, runner).pipe(Effect.flip)

    expect(error._tag).toBe('CommandRunError')
    expect(error.message).not.toContain('not-a-hash')
  }),
)

it.effect('re-prompts when the Vaultwarden password is shorter than 8 characters', () =>
  Effect.gen(function* () {
    const terminal = yield* scriptedTerminal(['short', 'abc', 'shortabc', 'shortabc'])
    const inputs: string[] = []
    const runner = makeRunnerRun((_command, _args, options) =>
      Effect.gen(function* () {
        const input = yield* readStdin(options?.stdin)
        inputs.push(input)
        return { exitCode: 0, stdout: `${vaultwardenPhc}\n`, stderr: '' }
      }),
    )
    const value = yield* runVaultwardenGenerator(terminal, runner)

    expect(value).toBe(vaultwardenPhc)
    expect(inputs).toEqual(['shortabc'])
  }),
)

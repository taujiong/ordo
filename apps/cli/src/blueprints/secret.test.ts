import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Record from 'effect/Record'
import * as Stream from 'effect/Stream'
import * as Terminal from 'effect/Terminal'
import * as TestConsole from 'effect/testing/TestConsole'

import { secretDefinitions } from '#/blueprints/secret.ts'
import type { SecretContext, SecretDefinition, SecretKey } from '#/blueprints/secret.ts'
import { Manifest } from '#/models/manifest.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { makeRunnerRun, scriptedTerminal, validManifest } from '#/test-support.ts'

const vaultwardenPhc = '$argon2id$v=19$m=65540,t=3,p=4$c2FsdA$aGFzaA'

const loadFixtures = () =>
  Effect.gen(function* () {
    const manifest = yield* Manifest.fromUnknown(validManifest)
    const host = Option.getOrThrow(manifest.resolveHost('intel-nixos'))
    const user = Option.getOrThrow(manifest.resolveUser('alice'))
    return { host, user }
  })

const unavailableTerminal = Terminal.make({
  columns: Effect.succeed(80),
  rows: Effect.succeed(24),
  size: Effect.die('unused'),
  readInput: Effect.die('unused'),
  readLine: Effect.die('unused'),
  display: () => Effect.void,
})

const runGenerator = (
  key: SecretKey,
  context: SecretContext,
  terminal: Terminal.Terminal = unavailableTerminal,
  runner: CommandRunnerApi = makeRunnerRun(() => Effect.die('unused')),
) =>
  definitionFor(key)
    .generator(key, context)
    .pipe(
      Effect.provide(
        Layer.mergeAll(FileSystem.layerNoop({}), Path.layer, Layer.succeed(CommandRunner, runner)),
      ),
      Effect.provideService(Terminal.Terminal, terminal),
    )

const definitionFor = (key: SecretKey): SecretDefinition =>
  Option.getOrThrow(Record.get(secretDefinitions, key))

it('gives every definition a non-empty description', () => {
  for (const [key, definition] of Object.entries(secretDefinitions)) {
    expect(definition.description, key).not.toBe('')
  }
})

it.effect('prompts for the restic password and confirms it', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const terminal = yield* scriptedTerminal(['restic-password', 'restic-password'])
    const value = yield* runGenerator('restic_password', { kind: 'host', host }, terminal)

    expect(value).toBe('restic-password')
    const logs = yield* TestConsole.logLines
    expect(logs.join('\n')).not.toContain(value)
  }),
)

it.effect('re-prompts when the restic password confirmation does not match', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const terminal = yield* scriptedTerminal([
      'first-password',
      'second-password',
      'final-password',
      'final-password',
    ])
    const value = yield* runGenerator('restic_password', { kind: 'host', host }, terminal)

    expect(value).toBe('final-password')
    const logs = yield* TestConsole.logLines
    expect(logs.join('\n')).toContain('Values did not match')
    expect(logs.join('\n')).not.toContain('first-password')
    expect(logs.join('\n')).not.toContain('second-password')
    expect(logs.join('\n')).not.toContain('final-password')
  }),
)

it.effect('hashes a confirmed Vaultwarden password with the official preset', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const terminal = yield* scriptedTerminal(['admin-password', 'admin-password'])
    const calls: Array<{
      readonly command: string
      readonly args: ReadonlyArray<string>
      readonly input: string
    }> = []
    const runner = makeRunnerRun((command, args, options) =>
      Effect.gen(function* () {
        const stdin = options?.stdin

        if (stdin === undefined || typeof stdin === 'string') {
          return yield* Effect.die('expected a stdin stream')
        }

        const input = yield* (stdin as Stream.Stream<Uint8Array>).pipe(
          Stream.decodeText,
          Stream.mkString,
        )
        calls.push({ command, args, input })
        return { exitCode: 0, stdout: `${vaultwardenPhc}\n`, stderr: '' }
      }),
    )
    const value = yield* runGenerator(
      'vaultwarden_admin_token',
      { kind: 'host', host },
      terminal,
      runner,
    )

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
    const { host } = yield* loadFixtures()
    const terminal = yield* scriptedTerminal(['valid-password', 'valid-password'])
    const runner = makeRunnerRun(() => Effect.succeed({ exitCode: 1, stdout: '', stderr: 'boom' }))
    const error = yield* runGenerator(
      'vaultwarden_admin_token',
      { kind: 'host', host },
      terminal,
      runner,
    ).pipe(Effect.flip)

    expect(error._tag).toBe('CommandExitNonZero')
    if (error._tag !== 'CommandExitNonZero') return
    expect(error.message).toContain('boom')
  }),
)

it.effect('rejects output that is not a Vaultwarden PHC string', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const terminal = yield* scriptedTerminal(['valid-password', 'valid-password'])
    const runner = makeRunnerRun(() =>
      Effect.succeed({ exitCode: 0, stdout: 'not-a-hash\n', stderr: '' }),
    )
    const error = yield* runGenerator(
      'vaultwarden_admin_token',
      { kind: 'host', host },
      terminal,
      runner,
    ).pipe(Effect.flip)

    expect(error._tag).toBe('CommandRunError')
    expect(error.message).not.toContain('not-a-hash')
  }),
)

it.effect('re-prompts when the Vaultwarden password is shorter than 8 characters', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const terminal = yield* scriptedTerminal(['short', 'abc', 'shortabc'])
    const inputs: string[] = []
    const runner = makeRunnerRun((_command, _args, options) =>
      Effect.gen(function* () {
        const stdin = options?.stdin

        if (stdin === undefined || typeof stdin === 'string') {
          return yield* Effect.die('expected a stdin stream')
        }

        const input = yield* (stdin as Stream.Stream<Uint8Array>).pipe(
          Stream.decodeText,
          Stream.mkString,
        )
        inputs.push(input)
        return { exitCode: 0, stdout: `${vaultwardenPhc}\n`, stderr: '' }
      }),
    )
    const value = yield* runGenerator(
      'vaultwarden_admin_token',
      { kind: 'host', host },
      terminal,
      runner,
    )

    expect(value).toBe(vaultwardenPhc)
    expect(inputs).toEqual(['shortabc'])
  }),
)

it.effect('prompts until a non-empty user secret is entered', () =>
  Effect.gen(function* () {
    const { user } = yield* loadFixtures()
    const terminal = yield* scriptedTerminal(['', 'user-secret'])
    const value = yield* runGenerator(
      'github_authentication_only_token',
      { kind: 'user', user },
      terminal,
    )

    expect(value).toBe('user-secret')
  }),
)

it.effect('prompts for a visible value when the key is not sensitive', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const terminal = yield* scriptedTerminal(['access-key-id'])
    const value = yield* runGenerator('AWS_ACCESS_KEY_ID', { kind: 'host', host }, terminal)

    expect(value).toBe('access-key-id')
  }),
)

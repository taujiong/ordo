import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as Stdio from 'effect/Stdio'
import * as Terminal from 'effect/Terminal'

import { PromptLive, PromptService } from '#/services/prompt.ts'
import type { PromptTextOptions } from '#/services/prompt.ts'
import { scriptedTerminal } from '#/test-support.ts'

const unavailableTerminal = Terminal.make({
  columns: Effect.succeed(80),
  rows: Effect.succeed(24),
  size: Effect.die('unused'),
  readInput: Effect.die('unused'),
  readLine: Effect.die('unused'),
  display: () => Effect.void,
})

const providePrompt =
  (terminal: Terminal.Terminal, interactive = true) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    program.pipe(
      // This test layer has no scoped resources, so building it per invocation is safe.
      // oxlint-disable-next-line effecttsgo/strict-effect-provide
      Effect.provide(
        PromptLive.pipe(
          Layer.provide(
            Layer.mergeAll(
              FileSystem.layerNoop({}),
              Path.layer,
              Layer.succeed(Terminal.Terminal, terminal),
              Stdio.layerTest({ stdinIsTerminal: Effect.succeed(interactive) }),
            ),
          ),
        ),
      ),
    )

const runText = (options: PromptTextOptions, terminal: Terminal.Terminal) =>
  Effect.gen(function* () {
    const prompt = yield* PromptService
    return yield* prompt.text(options)
  }).pipe(providePrompt(terminal))

it.effect('reports an interactive stdin', () =>
  Effect.gen(function* () {
    const prompt = yield* PromptService
    const interactive = yield* prompt.isInteractive

    expect(interactive).toBe(true)
  }).pipe(providePrompt(unavailableTerminal)),
)

it.effect('reports a non-interactive stdin', () =>
  Effect.gen(function* () {
    const prompt = yield* PromptService
    const interactive = yield* prompt.isInteractive

    expect(interactive).toBe(false)
  }).pipe(providePrompt(unavailableTerminal, false)),
)

it.effect('reads a visible text value', () =>
  Effect.gen(function* () {
    const terminal = yield* scriptedTerminal(['hello'])
    const value = yield* runText({ message: 'Name' }, terminal)

    expect(value).toBe('hello')
  }),
)

it.effect('reads a redacted text value', () =>
  Effect.gen(function* () {
    const terminal = yield* scriptedTerminal(['secret-value'])
    const value = yield* runText({ message: 'Token', redact: true }, terminal)

    expect(value).toBe('secret-value')
  }),
)

it.effect('validates and re-prompts', () =>
  Effect.gen(function* () {
    const terminal = yield* scriptedTerminal(['', 'valid'])
    const value = yield* runText(
      {
        message: 'Name',
        validate: (input) =>
          input === '' ? Effect.fail('A value is required') : Effect.succeed(input),
      },
      terminal,
    )

    expect(value).toBe('valid')
  }),
)

it.effect('confirms matching values', () =>
  Effect.gen(function* () {
    const terminal = yield* scriptedTerminal(['password', 'password'])
    const value = yield* runText({ message: 'Password', redact: true, confirm: true }, terminal)

    expect(value).toBe('password')
  }),
)

it.effect('fails when confirmation does not match', () =>
  Effect.gen(function* () {
    const terminal = yield* scriptedTerminal(['first', 'second'])
    const error = yield* runText(
      { message: 'Password', redact: true, confirm: true },
      terminal,
    ).pipe(Effect.flip)

    expect(error._tag).toBe('PromptError')
    expect(error.message).toContain('Values did not match')
  }),
)

it.effect('wraps a cancelled prompt in PromptError', () =>
  Effect.gen(function* () {
    const terminal = yield* scriptedTerminal([], { endQueue: true })
    const error = yield* runText({ message: 'Name' }, terminal).pipe(Effect.flip)

    expect(error._tag).toBe('PromptError')
    expect(error.cause).toMatchObject({ _tag: 'QuitError' })
    expect(error.message).toBe('The prompt was cancelled.')
  }),
)

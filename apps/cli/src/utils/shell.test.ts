import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Stdio from 'effect/Stdio'

import { isInteractiveShell } from '#/utils/shell.ts'

it.effect('reports an interactive stdin', () =>
  Effect.gen(function* () {
    const interactive = yield* isInteractiveShell

    expect(interactive).toBe(true)
  }).pipe(Effect.provide(Stdio.layerTest({ stdinIsTerminal: Effect.succeed(true) }))),
)

it.effect('reports a non-interactive stdin', () =>
  Effect.gen(function* () {
    const interactive = yield* isInteractiveShell

    expect(interactive).toBe(false)
  }).pipe(Effect.provide(Stdio.layerTest({ stdinIsTerminal: Effect.succeed(false) }))),
)

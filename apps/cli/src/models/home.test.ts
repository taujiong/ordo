import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'

import { HomeSchema } from '#/models/home.ts'

it.effect('HomeSchema accepts an IANA time zone', () =>
  Effect.gen(function* () {
    const home = yield* Schema.decodeEffect(HomeSchema)({ timeZone: 'UTC' })
    expect(home.timeZone).toBe('UTC')
  }),
)

it.effect('HomeSchema rejects an unknown time zone', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeEffect(HomeSchema)({ timeZone: 'Mars/Olympus' }).pipe(
      Effect.flip,
    )
    expect(error.message).toContain('expected an IANA time zone')
  }),
)

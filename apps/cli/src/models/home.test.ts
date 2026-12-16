import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'

import { HomeSchema } from '#/models/home.ts'

it.effect('HomeSchema accepts an IANA time zone and admins', () =>
  Effect.gen(function* () {
    const home = yield* Schema.decodeEffect(HomeSchema)({
      timeZone: 'UTC',
      admins: ['alice', 'alice'],
    })
    expect(home.timeZone).toBe('UTC')
    expect(home.admins).toEqual(['alice', 'alice'])
  }),
)

it.effect('HomeSchema rejects an unknown time zone', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeEffect(HomeSchema)({
      timeZone: 'Mars/Olympus',
      admins: ['alice'],
    }).pipe(Effect.flip)
    expect(error.message).toContain('expected an IANA time zone')
  }),
)

it.effect('HomeSchema rejects an empty admin list', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeUnknownEffect(HomeSchema)({
      timeZone: 'UTC',
      admins: [],
    }).pipe(Effect.flip)
    expect(error.message).toContain('Missing key')
  }),
)

it.effect('HomeSchema rejects invalid admin identifiers', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeEffect(HomeSchema)({
      timeZone: 'UTC',
      admins: ['9lives'],
    }).pipe(Effect.flip)
    expect(error.message).toContain('is not a valid user identifier')
  }),
)

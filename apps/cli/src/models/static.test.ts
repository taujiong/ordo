import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'

import { StaticSchema } from '#/models/static.ts'

const validStatic = {
  network: { domain: 'example.com' },
  smtp: { host: 'smtp.resend.com', user: 'resend', starttlsPort: 587 },
}

it.effect('StaticSchema accepts a valid static record', () =>
  Effect.gen(function* () {
    const value = yield* Schema.decodeEffect(StaticSchema)(validStatic)
    expect(value).toEqual(validStatic)
  }),
)

it.effect('StaticSchema requires a dotted lowercase smtp host', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeEffect(StaticSchema)({
      ...validStatic,
      smtp: { ...validStatic.smtp, host: 'localhost' },
    }).pipe(Effect.flip)

    expect(error.message).toContain('expected a lowercase DNS name')
  }),
)

it.effect('StaticSchema accepts an email-style smtp user', () =>
  Effect.gen(function* () {
    const value = yield* Schema.decodeEffect(StaticSchema)({
      ...validStatic,
      smtp: { ...validStatic.smtp, user: 'apikey@resend.dev' },
    })

    expect(value.smtp.user).toBe('apikey@resend.dev')
  }),
)

it.effect('StaticSchema rejects an empty or multiline smtp user', () =>
  Effect.gen(function* () {
    const empty = yield* Schema.decodeEffect(StaticSchema)({
      ...validStatic,
      smtp: { ...validStatic.smtp, user: '' },
    }).pipe(Effect.flip)
    expect(empty.message).toContain('expected a non-empty single-line SMTP user name')

    const multiline = yield* Schema.decodeEffect(StaticSchema)({
      ...validStatic,
      smtp: { ...validStatic.smtp, user: 'resend\napikey' },
    }).pipe(Effect.flip)
    expect(multiline.message).toContain('expected a non-empty single-line SMTP user name')
  }),
)

it.effect('StaticSchema rejects an out-of-range port', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeEffect(StaticSchema)({
      ...validStatic,
      smtp: { ...validStatic.smtp, starttlsPort: 70_000 },
    }).pipe(Effect.flip)

    expect(error.message).toContain('between')
  }),
)

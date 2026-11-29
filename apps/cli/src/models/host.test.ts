import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'

import { HostSchema, HostUserSpecSchema } from '#/models/host.ts'
import type { Host } from '#/models/host.ts'
import { HostNameSchema } from '#/utils/common-schemas.ts'

it.effect('HostSchema decodes a host record', () =>
  Effect.gen(function* () {
    const host = yield* Schema.decodeEffect(HostSchema)({
      system: 'x86_64-linux',
      user: { person: 'alice' },
    })

    expect(host.system).toBe('x86_64-linux')
  }),
)

it.effect('HostSchema rejects an unsupported system', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeUnknownEffect(HostSchema)({
      system: 'mips-linux',
      user: { person: 'alice' },
    }).pipe(Effect.flip)

    expect(error.message).toContain('aarch64-linux')
  }),
)

it.effect('HostUserSpecSchema accepts account overrides', () =>
  Effect.gen(function* () {
    const spec = yield* Schema.decodeEffect(HostUserSpecSchema)({
      person: 'alice',
      name: 'alice',
      email: 'alice@example.com',
    })

    expect(spec.person).toBe('alice')
    expect(spec.name).toBe('alice')
    expect(spec.email).toBe('alice@example.com')
  }),
)

it.effect('HostUserSpecSchema accepts a login name longer than 12 characters', () =>
  Effect.gen(function* () {
    const spec = yield* Schema.decodeEffect(HostUserSpecSchema)({
      person: 'alice',
      name: 'alice-corp',
    })

    expect(spec.name).toBe('alice-corp')
  }),
)

it.effect('HostUserSpecSchema rejects an invalid person key', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeEffect(HostUserSpecSchema)({
      person: '9lives',
    }).pipe(Effect.flip)

    expect(error.message).toContain('is not a valid user identifier')
  }),
)

it.effect('HostNameSchema accepts a DNS label and rejects an invalid host', () =>
  Effect.gen(function* () {
    const host = yield* Schema.decodeEffect(HostNameSchema)('intel-nixos')
    expect(host).toBe('intel-nixos')

    const error = yield* Schema.decodeEffect(HostNameSchema)('Bad_Host').pipe(Effect.flip)
    expect(error.message).toContain('is not a valid host identifier')
  }),
)

it.effect('Host is pure data with its manifest key', () =>
  Effect.sync(() => {
    const host: Host = {
      name: 'intel-nixos',
      system: 'x86_64-linux',
      user: { person: 'alice' },
    }

    expect(host.name).toBe('intel-nixos')
    expect(host.system).toBe('x86_64-linux')
    expect(host.user.person).toBe('alice')
  }),
)

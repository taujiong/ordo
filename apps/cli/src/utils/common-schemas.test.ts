import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import * as String from 'effect/String'

import {
  AgeRecipientSchema,
  DomainSchema,
  Ed25519SshPublicKeySchema,
  EmailSchema,
  HostNameSchema,
  PortSchema,
  TimeZoneSchema,
  UserNameSchema,
} from '#/utils/common-schemas.ts'

const SSH_KEY =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com'
const AGE_RECIPIENT = 'age1qyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqs3290gq'

it.effect('EmailSchema accepts one address and rejects a malformed one', () =>
  Effect.gen(function* () {
    const value = yield* Schema.decodeEffect(EmailSchema)('alice@example.com')
    expect(value).toBe('alice@example.com')

    const error = yield* Schema.decodeEffect(EmailSchema)('not-an-email').pipe(Effect.flip)
    expect(error.message).toContain('is not a single email address')
  }),
)

it.effect('UserNameSchema allows at most 12 characters', () =>
  Effect.gen(function* () {
    const value = yield* Schema.decodeEffect(UserNameSchema)('abcdefghijkl')
    expect(value).toBe('abcdefghijkl')

    const error = yield* Schema.decodeEffect(UserNameSchema)('abcdefghijklm').pipe(Effect.flip)
    expect(error.message).toContain('at most 12')
  }),
)

it.effect('UserNameSchema rejects invalid identifiers', () =>
  Effect.gen(function* () {
    const leadingDigit = yield* Schema.decodeEffect(UserNameSchema)('9lives').pipe(Effect.flip)
    expect(leadingDigit.message).toContain('is not a valid user identifier')

    const trailingHyphen = yield* Schema.decodeEffect(UserNameSchema)('alice-').pipe(Effect.flip)
    expect(trailingHyphen.message).toContain('is not a valid user identifier')
  }),
)

it.effect('HostNameSchema allows at most 12 characters', () =>
  Effect.gen(function* () {
    const value = yield* Schema.decodeEffect(HostNameSchema)('abcdefghijkl')
    expect(value).toBe('abcdefghijkl')

    const error = yield* Schema.decodeEffect(HostNameSchema)('abcdefghijklm').pipe(Effect.flip)
    expect(error.message).toContain('1-12')
  }),
)

it.effect('HostNameSchema rejects invalid hosts', () =>
  Effect.gen(function* () {
    const uppercase = yield* Schema.decodeEffect(HostNameSchema)('UPPERCASE').pipe(Effect.flip)
    expect(uppercase.message).toContain('is not a valid host identifier')

    const underscore = yield* Schema.decodeEffect(HostNameSchema)('bad_host').pipe(Effect.flip)
    expect(underscore.message).toContain('is not a valid host identifier')
  }),
)

it.effect('DomainSchema accepts a dotted lowercase name', () =>
  Effect.gen(function* () {
    const value = yield* Schema.decodeEffect(DomainSchema)('example.com')
    expect(value).toBe('example.com')
  }),
)

it.effect('DomainSchema rejects uppercase, single-label, and underscore names', () =>
  Effect.gen(function* () {
    const uppercase = yield* Schema.decodeEffect(DomainSchema)('Example.Com').pipe(Effect.flip)
    expect(uppercase.message).toContain('expected a lowercase DNS name')

    const singleLabel = yield* Schema.decodeEffect(DomainSchema)('localhost').pipe(Effect.flip)
    expect(singleLabel.message).toContain('expected a lowercase DNS name')

    const underscore = yield* Schema.decodeEffect(DomainSchema)('example_com.test').pipe(
      Effect.flip,
    )
    expect(underscore.message).toContain('expected a lowercase DNS name')
  }),
)

it.effect('DomainSchema allows a 63-character label and rejects a 64-character label', () =>
  Effect.gen(function* () {
    const label = String.repeat(63)('a')
    const value = yield* Schema.decodeEffect(DomainSchema)(`${label}.top`)
    expect(value).toBe(`${label}.top`)

    const tooLongLabel = String.repeat(64)('a')
    const tooLong = yield* Schema.decodeEffect(DomainSchema)(`${tooLongLabel}.top`).pipe(
      Effect.flip,
    )
    expect(tooLong.message).toContain('expected a lowercase DNS name')
  }),
)

it.effect('PortSchema accepts a valid port and rejects an out-of-range port', () =>
  Effect.gen(function* () {
    const value = yield* Schema.decodeEffect(PortSchema)(587)
    expect(value).toBe(587)

    const error = yield* Schema.decodeEffect(PortSchema)(70_000).pipe(Effect.flip)
    expect(error.message).toContain('between')
  }),
)

it.effect('Ed25519SshPublicKeySchema accepts only a single-line ed25519 key', () =>
  Effect.gen(function* () {
    const value = yield* Schema.decodeEffect(Ed25519SshPublicKeySchema)(SSH_KEY)
    expect(value).toBe(SSH_KEY)

    const unsupported = yield* Schema.decodeEffect(Ed25519SshPublicKeySchema)(
      'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQ',
    ).pipe(Effect.flip)
    expect(unsupported.message).toContain('expected a single-line ed25519 OpenSSH public key')

    const multiline = yield* Schema.decodeEffect(Ed25519SshPublicKeySchema)(`${SSH_KEY}\n`).pipe(
      Effect.flip,
    )
    expect(multiline.message).toContain('expected a single-line ed25519 OpenSSH public key')
  }),
)

it.effect('AgeRecipientSchema accepts one X25519 recipient and rejects invalid values', () =>
  Effect.gen(function* () {
    const value = yield* Schema.decodeEffect(AgeRecipientSchema)(AGE_RECIPIENT)
    expect(value).toBe(AGE_RECIPIENT)

    for (const invalid of [
      'age1short',
      `${AGE_RECIPIENT}0`,
      AGE_RECIPIENT.toUpperCase(),
      `${AGE_RECIPIENT.slice(0, -1)}p`,
      'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI',
    ]) {
      const error = yield* Schema.decodeEffect(AgeRecipientSchema)(invalid).pipe(Effect.flip)
      expect(error.message).toContain('expected an age X25519 recipient')
    }
  }),
)

it.effect('TimeZoneSchema accepts an IANA zone and rejects an unknown zone', () =>
  Effect.gen(function* () {
    const value = yield* Schema.decodeEffect(TimeZoneSchema)('UTC')
    expect(value).toBe('UTC')

    const error = yield* Schema.decodeEffect(TimeZoneSchema)('Mars/Olympus').pipe(Effect.flip)
    expect(error.message).toContain('expected an IANA time zone')
  }),
)

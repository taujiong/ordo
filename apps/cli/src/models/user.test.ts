import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'

import { User, UserSchema } from '#/models/user.ts'

const SSH_KEY =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com'
const AGE_RECIPIENT = 'age1qyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqs3290gq'

it.effect('UserSchema decodes a valid user record', () =>
  Effect.gen(function* () {
    const user = yield* Schema.decodeEffect(UserSchema)({
      email: 'alice@example.com',
      sshPublicKey: SSH_KEY,
      ageRecipient: AGE_RECIPIENT,
      authorizedUsers: ['bob'],
    })

    expect(user).toEqual({
      email: 'alice@example.com',
      sshPublicKey: SSH_KEY,
      ageRecipient: AGE_RECIPIENT,
      authorizedUsers: ['bob'],
    })
  }),
)

it.effect('UserSchema rejects an invalid email', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeEffect(UserSchema)({
      email: 'not-an-email',
      sshPublicKey: SSH_KEY,
      ageRecipient: AGE_RECIPIENT,
      authorizedUsers: [],
    }).pipe(Effect.flip)

    expect(error.message).toContain('is not a single email address')
  }),
)

it.effect('UserSchema accepts only ed25519 SSH keys', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeEffect(UserSchema)({
      email: 'alice@example.com',
      sshPublicKey: 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQ',
      ageRecipient: AGE_RECIPIENT,
      authorizedUsers: [],
    }).pipe(Effect.flip)

    expect(error.message).toContain('expected a single-line ed25519 OpenSSH public key')
  }),
)

it.effect('UserSchema rejects a multi-line SSH key', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeEffect(UserSchema)({
      email: 'alice@example.com',
      sshPublicKey: `${SSH_KEY}\n`,
      ageRecipient: AGE_RECIPIENT,
      authorizedUsers: [],
    }).pipe(Effect.flip)

    expect(error.message).toContain('expected a single-line ed25519 OpenSSH public key')
  }),
)

it.effect('UserSchema rejects an invalid age recipient', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeEffect(UserSchema)({
      email: 'alice@example.com',
      sshPublicKey: SSH_KEY,
      ageRecipient: 'age1not-valid',
      authorizedUsers: [],
    }).pipe(Effect.flip)

    expect(error.message).toContain('expected an age X25519 recipient')
  }),
)

it.effect('UserSchema rejects invalid authorized user keys', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeEffect(UserSchema)({
      email: 'alice@example.com',
      sshPublicKey: SSH_KEY,
      ageRecipient: AGE_RECIPIENT,
      authorizedUsers: ['9lives'],
    }).pipe(Effect.flip)

    expect(error.message).toContain('is not a valid user identifier')
  }),
)

it('User.fromManifest resolves authorized keys and deduplicates them', () => {
  const user = User.fromManifest(
    'alice',
    {
      email: 'alice@example.com',
      sshPublicKey: SSH_KEY,
      ageRecipient: AGE_RECIPIENT,
      authorizedUsers: ['bob', 'alice'],
    },
    {
      alice: {
        email: 'alice@example.com',
        sshPublicKey: SSH_KEY,
        ageRecipient: AGE_RECIPIENT,
        authorizedUsers: ['bob'],
      },
      bob: {
        email: 'bob@example.com',
        sshPublicKey: `${SSH_KEY} bob@example.com`,
        ageRecipient: AGE_RECIPIENT,
        authorizedUsers: [],
      },
    },
  )

  expect(user.person).toBe('alice')
  expect(user.name).toBe('alice')
  expect(user.email).toBe('alice@example.com')
  expect(user.sshPublicKey).toBe(SSH_KEY)
  expect(user.ageRecipient).toBe(AGE_RECIPIENT)
  expect(user.authorizedSshKeys).toEqual([SSH_KEY, `${SSH_KEY} bob@example.com`])
})

it('User.withOverrides applies account and contact overrides', () => {
  const base = User.fromManifest(
    'alice',
    {
      email: 'alice@example.com',
      sshPublicKey: SSH_KEY,
      ageRecipient: AGE_RECIPIENT,
      authorizedUsers: [],
    },
    {},
  )
  const overridden = base.withOverrides({ name: 'alice-corp', email: 'corp@example.com' })

  expect(overridden.person).toBe('alice')
  expect(overridden.name).toBe('alice-corp')
  expect(overridden.email).toBe('corp@example.com')
  expect(overridden.sshPublicKey).toBe(SSH_KEY)
  expect(overridden.ageRecipient).toBe(AGE_RECIPIENT)
  expect(overridden.authorizedSshKeys).toEqual([SSH_KEY])
})

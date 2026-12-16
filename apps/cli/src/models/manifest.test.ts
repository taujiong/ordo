import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'

import { Manifest } from '#/models/manifest.ts'
import type { ManifestData } from '#/models/manifest.ts'
import { darwinHost, nixosHost } from '#/test-support.ts'

const SSH_KEY =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com'
const AGE_RECIPIENT = 'age1qyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqs3290gq'

const validData: ManifestData = {
  home: { timeZone: 'UTC', admins: ['alice'] },
  static: {
    network: { domain: 'example.com' },
    smtp: { host: 'smtp.example.com', user: 'alice', starttlsPort: 587 },
  },
  hosts: {
    'intel-nixos': nixosHost('alice'),
    'm1-mac': {
      ...darwinHost('alice'),
      user: {
        ...darwinHost('alice').user,
        name: 'alice',
        email: 'alice@example.com',
      },
    },
  },
  users: {
    alice: {
      email: 'alice@example.com',
      sshPublicKey: SSH_KEY,
      ageRecipient: AGE_RECIPIENT,
      authorizedUsers: ['bob'],
    },
    bob: {
      email: 'bob@example.com',
      sshPublicKey: SSH_KEY,
      ageRecipient: 'age1qgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpquuzgag',
      authorizedUsers: [],
    },
  },
}

const resolveManifest = (data: unknown = validData) => Manifest.fromUnknown(data)

it.effect('decodes a manifest and exposes sorted host names', () =>
  Effect.gen(function* () {
    const manifest = yield* resolveManifest()

    expect(manifest.hostNames).toEqual(['intel-nixos', 'm1-mac'])
  }),
)

it.effect('exposes the decoded source for the renderers', () =>
  Effect.gen(function* () {
    const manifest = yield* resolveManifest()

    expect(manifest.source.static.network.domain).toBe('example.com')
    expect(
      manifest.source.hosts['intel-nixos']?.nixHostConfigurations.custom.tailscale.enable,
    ).toBe(true)
  }),
)

it.effect('allows empty hosts', () =>
  Effect.gen(function* () {
    const manifest = yield* resolveManifest({ ...validData, hosts: {} })

    expect(manifest.hostNames).toEqual([])
  }),
)

it.effect('rejects an invalid host name in the record key', () =>
  Effect.gen(function* () {
    const error = yield* resolveManifest({
      ...validData,
      hosts: { Bad_Host: nixosHost('alice') },
    }).pipe(Effect.flip)

    expect(error.issues).toEqual([
      {
        path: 'hosts.Bad_Host',
        message: 'Expected no excess property',
      },
    ])
  }),
)

it.effect('rejects an invalid user key in the record key', () =>
  Effect.gen(function* () {
    const error = yield* resolveManifest({
      ...validData,
      users: {
        'Bad-': {
          email: 'bad@example.com',
          sshPublicKey: SSH_KEY,
          ageRecipient: AGE_RECIPIENT,
          authorizedUsers: [],
        },
      },
    }).pipe(Effect.flip)

    expect(error.issues).toEqual([
      {
        path: 'users.Bad-',
        message: 'Expected no excess property',
      },
    ])
  }),
)

it.effect('reports an invalid record key without decoding its value', () =>
  Effect.gen(function* () {
    const error = yield* resolveManifest({
      ...validData,
      hosts: {
        Bad_Host: { ...nixosHost('alice'), system: 'mips-linux' },
      },
    }).pipe(Effect.flip)

    expect(error.issues).toEqual([
      {
        path: 'hosts.Bad_Host',
        message: 'Expected no excess property',
      },
    ])
  }),
)

it.effect('reports a NixOS-only option on a Darwin host once', () =>
  Effect.gen(function* () {
    const host = darwinHost('alice')
    const error = yield* resolveManifest({
      ...validData,
      hosts: {
        ...validData.hosts,
        'm1-mac': {
          ...host,
          nixHostConfigurations: {
            ...host.nixHostConfigurations,
            custom: { ...host.nixHostConfigurations.custom, msmtp: { enable: true } },
          },
        },
      },
    }).pipe(Effect.flip)

    expect(error.issues).toEqual([
      {
        path: 'hosts.m1-mac.nixHostConfigurations.custom.msmtp',
        message: 'Expected no excess property',
      },
    ])
  }),
)

it.effect('formats unusual record keys as bracketed path segments', () =>
  Effect.gen(function* () {
    const error = yield* resolveManifest({
      ...validData,
      hosts: { 'Bad.Host': nixosHost('alice') },
    }).pipe(Effect.flip)

    expect(error.issues).toEqual([
      {
        path: 'hosts["Bad.Host"]',
        message: 'Expected no excess property',
      },
    ])
  }),
)

it.effect('formats array indexes in schema paths', () =>
  Effect.gen(function* () {
    const error = yield* resolveManifest({
      ...validData,
      users: {
        alice: {
          email: 'alice@example.com',
          sshPublicKey: SSH_KEY,
          ageRecipient: AGE_RECIPIENT,
          authorizedUsers: [42],
        },
      },
    }).pipe(Effect.flip)

    expect(error.issues).toEqual([
      {
        path: 'users.alice.authorizedUsers[0]',
        message: expect.stringContaining('Expected'),
      },
    ])
  }),
)

it.effect('rejects a non-object manifest', () =>
  Effect.gen(function* () {
    const error = yield* resolveManifest(null).pipe(Effect.flip)

    expect(error.issues[0]?.path).toBe('')
    expect(error.issues[0]?.message).toContain('Expected')
    expect(error.message).toContain('Expected')
  }),
)

it.effect('rejects an excess property', () =>
  Effect.gen(function* () {
    const error = yield* resolveManifest({ ...validData, extra: true }).pipe(Effect.flip)

    expect(error.issues).toEqual([{ path: 'extra', message: 'Expected no excess property' }])
  }),
)

it.effect('rejects a host person that is not a user', () =>
  Effect.gen(function* () {
    const error = yield* resolveManifest({
      ...validData,
      hosts: { 'intel-nixos': nixosHost('carol') },
    }).pipe(Effect.flip)

    expect(error.issues).toEqual([
      { path: 'hosts.intel-nixos.user.person', message: "Unknown user 'carol'" },
    ])
  }),
)

it.effect('rejects an authorized user that is not a user', () =>
  Effect.gen(function* () {
    const error = yield* resolveManifest({
      ...validData,
      users: {
        ...validData.users,
        alice: {
          email: 'alice@example.com',
          sshPublicKey: SSH_KEY,
          ageRecipient: AGE_RECIPIENT,
          authorizedUsers: ['carol'],
        },
      },
    }).pipe(Effect.flip)

    expect(error.issues).toEqual([
      { path: 'users.alice.authorizedUsers[0]', message: "Unknown user 'carol'" },
    ])
  }),
)

it.effect('rejects a home admin that is not a user', () =>
  Effect.gen(function* () {
    const error = yield* resolveManifest({
      ...validData,
      home: { ...validData.home, admins: ['alice', 'carol'] },
    }).pipe(Effect.flip)

    expect(error.issues).toEqual([{ path: 'home.admins[1]', message: "Unknown user 'carol'" }])
  }),
)

it.effect('rejects an empty home admin list', () =>
  Effect.gen(function* () {
    const error = yield* resolveManifest({
      ...validData,
      home: { ...validData.home, admins: [] },
    }).pipe(Effect.flip)

    expect(error.issues).toEqual([{ path: 'home.admins[0]', message: 'Missing key' }])
  }),
)

it.effect('collects every reference issue in one error, sorted by name', () =>
  Effect.gen(function* () {
    const error = yield* resolveManifest({
      ...validData,
      hosts: {
        'm1-mac': darwinHost('dave'),
        'intel-nixos': nixosHost('carol'),
      },
      users: {
        ...validData.users,
        alice: {
          email: 'alice@example.com',
          sshPublicKey: SSH_KEY,
          ageRecipient: AGE_RECIPIENT,
          authorizedUsers: ['erin'],
        },
      },
    }).pipe(Effect.flip)

    expect(error.issues).toEqual([
      { path: 'hosts.intel-nixos.user.person', message: "Unknown user 'carol'" },
      { path: 'hosts.m1-mac.user.person', message: "Unknown user 'dave'" },
      { path: 'users.alice.authorizedUsers[0]', message: "Unknown user 'erin'" },
    ])
  }),
)

it.effect('resolves a host by name', () =>
  Effect.gen(function* () {
    const manifest = yield* resolveManifest()
    const host = Option.getOrThrow(manifest.resolveHost('intel-nixos'))

    expect(host.name).toBe('intel-nixos')
    expect(host.user.name).toBe('alice')
    expect(Option.isNone(manifest.resolveHost('missing'))).toBe(true)
  }),
)

it.effect('resolves a user by name', () =>
  Effect.gen(function* () {
    const manifest = yield* resolveManifest()
    const user = Option.getOrThrow(manifest.resolveUser('bob'))

    expect(user.name).toBe('bob')
    expect(Option.isNone(manifest.resolveUser('missing'))).toBe(true)
  }),
)

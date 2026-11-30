import { expect, it } from '@effect/vitest'
import * as Array from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Order from 'effect/Order'
import * as Record from 'effect/Record'

import { Manifest } from '#/models/manifest.ts'
import type { ManifestData } from '#/models/manifest.ts'
import { darwinHost, homeConfig, nixosHost } from '#/test-support.ts'

const SSH_KEY =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com'

const validData: ManifestData = {
  home: { timeZone: 'UTC' },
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
      authorizedUsers: ['bob'],
    },
    bob: {
      email: 'bob@example.com',
      sshPublicKey: SSH_KEY,
      authorizedUsers: [],
    },
  },
}

const resolveManifest = (data: unknown = validData) => Manifest.fromUnknown(data)

it.effect('builds pure host and user data', () =>
  Effect.gen(function* () {
    const manifest = yield* resolveManifest()
    const intelNixos = manifest.hosts['intel-nixos']
    const m1Mac = manifest.hosts['m1-mac']
    const alice = manifest.users['alice']
    if (intelNixos === undefined || m1Mac === undefined || alice === undefined) {
      throw new Error('missing resolved records')
    }

    expect(manifest.hostNames).toEqual(['intel-nixos', 'm1-mac'])
    expect(Array.sort(Record.keys(manifest.hosts), Order.String)).toEqual(['intel-nixos', 'm1-mac'])
    expect(Array.sort(Record.keys(manifest.users), Order.String)).toEqual(['alice', 'bob'])
    expect(manifest.home).toEqual(validData.home)
    expect(manifest.static).toEqual(validData.static)

    expect(alice.name).toBe('alice')
    expect(alice.email).toBe('alice@example.com')
    expect(alice.authorizedUsers).toEqual(['bob'])

    expect(intelNixos.name).toBe('intel-nixos')
    expect(intelNixos.system).toBe('x86_64-linux')
    expect(intelNixos.user).toEqual({ person: 'alice', nixHomeConfigurations: homeConfig() })
    expect(m1Mac.user.name).toBe('alice')
    expect(m1Mac.user.email).toBe('alice@example.com')
  }),
)

it.effect('resolveUser and resolveHost return pure data or none', () =>
  Effect.gen(function* () {
    const manifest = yield* resolveManifest()
    const intelNixos = manifest.resolveHost('intel-nixos')
    const alice = manifest.resolveUser('alice')

    expect(Option.isSome(intelNixos)).toBe(true)
    expect(Option.isSome(alice)).toBe(true)
    if (Option.isSome(intelNixos) && Option.isSome(alice)) {
      expect(intelNixos.value.name).toBe('intel-nixos')
      expect(alice.value.name).toBe('alice')
    }

    expect(Option.isNone(manifest.resolveHost('missing'))).toBe(true)
    expect(Option.isNone(manifest.resolveUser('missing'))).toBe(true)
  }),
)

it.effect('does not resolve inherited object properties', () =>
  Effect.gen(function* () {
    const manifest = yield* resolveManifest()

    expect(Option.isNone(manifest.resolveHost('constructor'))).toBe(true)
    expect(Option.isNone(manifest.resolveUser('constructor'))).toBe(true)
    expect(Option.isNone(manifest.resolveUser('__proto__'))).toBe(true)
  }),
)

it.effect('keeps a __proto__ user as an own registry entry', () =>
  Effect.gen(function* () {
    const data = { ...validData, users: { ...validData.users } }
    Object.defineProperty(data.users, '__proto__', {
      configurable: true,
      enumerable: true,
      value: {
        email: 'proto@example.com',
        sshPublicKey: SSH_KEY,
        authorizedUsers: [],
      },
      writable: true,
    })

    const manifest = yield* resolveManifest(data)
    const protoUser = manifest.resolveUser('__proto__')

    expect(Object.getPrototypeOf(manifest.users)).toBe(Object.prototype)
    expect(Array.sort(Record.keys(manifest.users), Order.String)).toEqual([
      '__proto__',
      'alice',
      'bob',
    ])
    expect(Option.isSome(protoUser)).toBe(true)
    if (Option.isSome(protoUser)) {
      expect(protoUser.value.name).toBe('__proto__')
      expect(protoUser.value.email).toBe('proto@example.com')
    }
  }),
)

it.effect('allows empty hosts and users for the services to validate', () =>
  Effect.gen(function* () {
    const manifest = yield* resolveManifest({ ...validData, hosts: {}, users: {} })

    expect(manifest.hostNames).toEqual([])
    expect(manifest.users).toEqual({})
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
        message: expect.stringContaining("'Bad_Host' is not a valid host identifier"),
      },
    ])
  }),
)

it.effect('rejects an invalid user key in the record key', () =>
  Effect.gen(function* () {
    const error = yield* resolveManifest({
      ...validData,
      users: { 'Bad-': { email: 'bad@example.com', sshPublicKey: SSH_KEY, authorizedUsers: [] } },
    }).pipe(Effect.flip)

    expect(error.issues).toEqual([
      {
        path: 'users.Bad-',
        message: expect.stringContaining("'Bad-' is not a valid user identifier"),
      },
    ])
  }),
)

it.effect('reports key and value issues together', () =>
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
        message: expect.stringContaining("'Bad_Host' is not a valid host identifier"),
      },
      {
        path: 'hosts.Bad_Host.system',
        message: expect.stringContaining('Expected'),
      },
    ])
  }),
)

it.effect('reports a missing platform option once', () =>
  Effect.gen(function* () {
    const host = nixosHost('alice')
    const { msmtp: _msmtp, ...incomplete } = host.nixSystemConfigurations
    const error = yield* resolveManifest({
      ...validData,
      hosts: { 'intel-nixos': { ...host, nixSystemConfigurations: incomplete } },
    }).pipe(Effect.flip)

    expect(error.issues).toEqual([
      {
        path: 'hosts.intel-nixos.nixSystemConfigurations.msmtp',
        message: 'Missing key',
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
        'm1-mac': {
          ...host,
          nixSystemConfigurations: { ...host.nixSystemConfigurations, msmtp: { enable: true } },
        },
      },
    }).pipe(Effect.flip)

    expect(error.issues).toEqual([
      {
        path: 'hosts.m1-mac.nixSystemConfigurations.msmtp',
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
        message: expect.stringContaining("'Bad.Host' is not a valid host identifier"),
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

it.effect('rejects a missing user reference only when the service validates relations', () =>
  Effect.gen(function* () {
    const manifest = yield* resolveManifest({
      ...validData,
      hosts: { 'intel-nixos': nixosHost('nobody') },
    })

    expect(Option.isNone(manifest.resolveUser('nobody'))).toBe(true)
    expect(Option.isSome(manifest.resolveHost('intel-nixos'))).toBe(true)
  }),
)

it.effect('rejects an excess property', () =>
  Effect.gen(function* () {
    const error = yield* resolveManifest({ ...validData, extra: true }).pipe(Effect.flip)

    expect(error.issues).toEqual([{ path: 'extra', message: 'Expected no excess property' }])
  }),
)

import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'

import { Host, HostSchema, HostUserSpecSchema } from '#/models/host.ts'
import { Manifest } from '#/models/manifest.ts'
import { darwinHost, homeConfig, nixosHost, validManifest } from '#/test-support.ts'
import { HostNameSchema } from '#/utils/common-schemas.ts'

it.effect('HostSchema decodes a Linux host record', () =>
  Effect.gen(function* () {
    const host = yield* Schema.decodeEffect(HostSchema)(nixosHost('alice'))

    expect(host.system).toBe('x86_64-linux')
    expect(host.nixSystemConfigurations.openssh.enable).toBe(true)
    expect(host.user.nixHomeConfigurations.nix.injectAccessTokens).toBe(true)
  }),
)

it.effect('HostSchema decodes a Darwin host record', () =>
  Effect.gen(function* () {
    const host = yield* Schema.decodeEffect(HostSchema)(darwinHost('alice'))

    expect(host.system).toBe('aarch64-darwin')
    expect(host.nixSystemConfigurations.tailscale.advertiseExitNode).toBe(true)
  }),
)

it.effect('HostSchema round-trips a host record', () =>
  Effect.gen(function* () {
    const host = yield* Schema.decodeEffect(HostSchema)(nixosHost('alice'))
    const encoded = yield* Schema.encodeEffect(HostSchema)(host)

    expect(encoded).toEqual(nixosHost('alice'))
  }),
)

it.effect('HostSchema rejects an unsupported system', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeEffect(HostSchema)({
      ...nixosHost('alice'),
      system: 'mips-linux',
    }).pipe(Effect.flip)

    expect(error.message).toContain('aarch64-linux')
  }),
)

it.effect('HostSchema rejects a NixOS-only option on a Darwin host', () =>
  Effect.gen(function* () {
    const host = darwinHost('alice')
    const error = yield* Schema.decodeEffect(HostSchema, {
      onExcessProperty: 'error',
    })({
      ...host,
      nixSystemConfigurations: { ...host.nixSystemConfigurations, msmtp: { enable: true } },
    }).pipe(Effect.flip)

    expect(error.message).toContain('msmtp')
  }),
)

it.effect('HostSchema requires every custom option', () =>
  Effect.gen(function* () {
    const host = nixosHost('alice')
    const { msmtp: _msmtp, ...incomplete } = host.nixSystemConfigurations
    const error = yield* Schema.decodeEffect(HostSchema)({
      ...host,
      nixSystemConfigurations: incomplete,
    }).pipe(Effect.flip)

    expect(error.message).toContain('msmtp')
  }),
)

it.effect('HostUserSpecSchema accepts account overrides', () =>
  Effect.gen(function* () {
    const spec = yield* Schema.decodeEffect(HostUserSpecSchema)({
      person: 'alice',
      name: 'alice',
      email: 'alice@example.com',
      nixHomeConfigurations: homeConfig(),
    })

    expect(spec.person).toBe('alice')
    expect(spec.name).toBe('alice')
    expect(spec.email).toBe('alice@example.com')
  }),
)

it.effect('HostUserSpecSchema rejects a login name longer than 12 characters', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeEffect(HostUserSpecSchema)({
      person: 'alice',
      name: 'alice-corporation',
      nixHomeConfigurations: homeConfig(),
    }).pipe(Effect.flip)

    expect(error.message).toContain('is not a valid user identifier')
  }),
)

it.effect('HostUserSpecSchema rejects an invalid person key', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeEffect(HostUserSpecSchema)({
      person: '9lives',
      nixHomeConfigurations: homeConfig(),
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

const resolveHost = (data = validManifest, name = 'intel-nixos') =>
  Effect.gen(function* () {
    const manifest = yield* Manifest.fromUnknown(data)
    return Option.getOrThrow(manifest.resolveHost(name))
  })

it.effect('Host exposes its name, platform, and resolved account', () =>
  Effect.gen(function* () {
    const host = yield* resolveHost()

    expect(host).toBeInstanceOf(Host)
    expect(host.name).toBe('intel-nixos')
    expect(host.isDarwin).toBe(false)
    expect(host.nixSystemConfigurationAttr).toBe('nixosConfigurations')
    expect(host.accountName).toBe('alice')
    expect(Option.map(host.user, (user) => user.name)).toEqual(Option.some('alice'))
  }),
)

it.effect('Host reports Darwin and an explicit account-name override', () =>
  Effect.gen(function* () {
    const data = {
      ...validManifest,
      hosts: {
        ...validManifest.hosts,
        'm1-mac': {
          ...darwinHost('alice'),
          user: {
            ...darwinHost('alice').user,
            name: 'alice-corp',
          },
        },
      },
    }
    const host = yield* resolveHost(data, 'm1-mac')

    expect(host.isDarwin).toBe(true)
    expect(host.nixSystemConfigurationAttr).toBe('darwinConfigurations')
    expect(host.accountName).toBe('alice-corp')
  }),
)

it.effect('Host.user is empty when the referenced person is absent', () =>
  Effect.gen(function* () {
    const host = yield* resolveHost({ ...validManifest, users: {} })

    expect(Option.isNone(host.user)).toBe(true)
  }),
)

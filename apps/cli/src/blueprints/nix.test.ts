import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'

import {
  NixDarwinConfigurationSchema,
  NixHomeManagerConfigurationSchema,
  NixLinuxConfigurationSchema,
  UnsupportedNixSystemError,
  resolveNixSystemConfigurationAttr,
} from '#/blueprints/nix.ts'

const linuxDefaults = {
  custom: {
    msmtp: { enable: true },
    openssh: { enable: true },
    postgresql: { enable: false },
    smartd: { enable: true },
    tailscale: { enable: false, advertiseExitNode: false },
    traefik: { enable: false },
    vaultwarden: { enable: false },
  },
  services: { traefik: { dynamicConfigOptions: {} } },
}

const darwinDefaults = {
  custom: {
    openssh: { enable: true },
    tailscale: { enable: false, advertiseExitNode: false },
    traefik: { enable: false },
  },
  services: { traefik: { dynamicConfigOptions: {} } },
}

it.effect('resolves a supported system to its Nix flake output', () =>
  Effect.gen(function* () {
    const darwin = yield* resolveNixSystemConfigurationAttr('aarch64-darwin')
    const linux = yield* resolveNixSystemConfigurationAttr('aarch64-linux')
    const x64 = yield* resolveNixSystemConfigurationAttr('x86_64-linux')

    expect(darwin).toBe('darwinConfigurations')
    expect(linux).toBe('nixosConfigurations')
    expect(x64).toBe('nixosConfigurations')

    const error = yield* resolveNixSystemConfigurationAttr('mips-linux').pipe(Effect.flip)
    expect(error).toBeInstanceOf(UnsupportedNixSystemError)
    expect(error.message).toBe(
      "Unsupported Nix system 'mips-linux'. Supported systems are aarch64-darwin, aarch64-linux, x86_64-linux.",
    )
  }),
)

it.effect('NixLinuxConfigurationSchema applies every default', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(NixLinuxConfigurationSchema, {
      onExcessProperty: 'error',
    })({})

    expect(config).toEqual(linuxDefaults)
  }),
)

it.effect('NixLinuxConfigurationSchema merges sparse overrides over the defaults', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(NixLinuxConfigurationSchema, {
      onExcessProperty: 'error',
    })({
      custom: {
        tailscale: { enable: true, advertiseExitNode: true },
        traefik: { enable: true },
        msmtp: { enable: false },
      },
      services: { traefik: { dynamicConfigOptions: {} } },
    })

    expect(config.custom.tailscale).toEqual({ enable: true, advertiseExitNode: true })
    expect(config.custom.traefik).toEqual({ enable: true })
    expect(config.services).toEqual({ traefik: { dynamicConfigOptions: {} } })
    expect(config.custom.msmtp).toEqual({ enable: false })
    expect(config.custom.smartd).toEqual({ enable: true })
  }),
)

it.effect('NixLinuxConfigurationSchema rejects an unknown Traefik key', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeUnknownEffect(NixLinuxConfigurationSchema, {
      onExcessProperty: 'error',
    })({
      custom: { traefik: { enable: true } },
      services: {
        traefik: {
          dynamicConfigOptions: {
            http: {
              routers: {},
              services: {},
              middlewares: {},
            },
          },
        },
      },
    }).pipe(Effect.flip)

    expect(error.message).toContain('middlewares')
  }),
)

it.effect('NixLinuxConfigurationSchema defaults router entrypoints to https', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(NixLinuxConfigurationSchema, {
      onExcessProperty: 'error',
    })({
      custom: { traefik: { enable: true } },
      services: {
        traefik: {
          dynamicConfigOptions: {
            http: {
              routers: { hello: { rule: 'Host(`hello.example.com`)', service: 'hello' } },
              services: {},
            },
          },
        },
      },
    })

    expect(config.services.traefik.dynamicConfigOptions).toEqual({
      http: {
        routers: {
          hello: { rule: 'Host(`hello.example.com`)', service: 'hello', entrypoints: ['https'] },
        },
        services: {},
      },
    })
  }),
)

it.effect('NixLinuxConfigurationSchema rejects non-https router entrypoints', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeUnknownEffect(NixLinuxConfigurationSchema, {
      onExcessProperty: 'error',
    })({
      custom: { traefik: { enable: true } },
      services: {
        traefik: {
          dynamicConfigOptions: {
            http: {
              routers: {
                hello: {
                  rule: 'Host(`hello.example.com`)',
                  service: 'hello',
                  entrypoints: ['http'],
                },
              },
              services: {},
            },
          },
        },
      },
    }).pipe(Effect.flip)

    expect(error.message).toContain('https')
  }),
)

it.effect('NixDarwinConfigurationSchema applies its defaults', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(NixDarwinConfigurationSchema, {
      onExcessProperty: 'error',
    })({})

    expect(config).toEqual(darwinDefaults)
  }),
)

it.effect('NixDarwinConfigurationSchema decodes its surface and rejects NixOS-only options', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(NixDarwinConfigurationSchema, {
      onExcessProperty: 'error',
    })({
      custom: {
        tailscale: { enable: true, advertiseExitNode: true },
        traefik: { enable: true },
      },
      services: { traefik: { dynamicConfigOptions: {} } },
    })

    expect(config.custom.tailscale.advertiseExitNode).toBe(true)
    expect(config.services).toEqual({ traefik: { dynamicConfigOptions: {} } })

    const error = yield* Schema.decodeUnknownEffect(NixDarwinConfigurationSchema, {
      onExcessProperty: 'error',
    })({ custom: { msmtp: { enable: true } } }).pipe(Effect.flip)

    expect(error.message).toContain('msmtp')
  }),
)

it.effect('NixHomeManagerConfigurationSchema defaults to injecting access tokens', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(NixHomeManagerConfigurationSchema, {
      onExcessProperty: 'error',
    })({})

    expect(config).toEqual({ custom: { nix: { injectAccessTokens: true } } })
  }),
)

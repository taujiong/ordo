import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'

import {
  HomeManagerConfigurationSchema,
  NixDarwinConfigurationSchema,
  NixOSConfigurationSchema,
  UnsupportedNixSystemError,
  resolveNixSystemConfigurationAttr,
} from '#/blueprints/nix.ts'

const nixosDefaults = {
  custom: {
    msmtp: { enable: true },
    openssh: { enable: true },
    postgresql: { enable: false },
    restic: { enable: false, repository: null, requiresMountsFor: [] },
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
    const x64Darwin = yield* resolveNixSystemConfigurationAttr('x86_64-darwin')
    const nixos = yield* resolveNixSystemConfigurationAttr('aarch64-linux')
    const x64 = yield* resolveNixSystemConfigurationAttr('x86_64-linux')

    expect(darwin).toBe('darwinConfigurations')
    expect(x64Darwin).toBe('darwinConfigurations')
    expect(nixos).toBe('nixosConfigurations')
    expect(x64).toBe('nixosConfigurations')

    const error = yield* resolveNixSystemConfigurationAttr('mips-linux').pipe(Effect.flip)
    expect(error).toBeInstanceOf(UnsupportedNixSystemError)
    expect(error.message).toBe(
      "Unsupported Nix system 'mips-linux'. Supported systems are aarch64-darwin, aarch64-linux, x86_64-darwin, x86_64-linux.",
    )
  }),
)

it.effect('NixOSConfigurationSchema applies every default', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(NixOSConfigurationSchema, {
      onExcessProperty: 'error',
    })({})

    expect(config).toEqual(nixosDefaults)
  }),
)

it.effect('NixOSConfigurationSchema merges sparse overrides over the defaults', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(NixOSConfigurationSchema, {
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

it.effect('NixOSConfigurationSchema decodes restic and rejects Nix-only restic keys', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(NixOSConfigurationSchema, {
      onExcessProperty: 'error',
    })({
      custom: {
        restic: { enable: true, repository: '/data/restic', requiresMountsFor: ['/data'] },
      },
    })

    expect(config.custom.restic).toEqual({
      enable: true,
      repository: '/data/restic',
      requiresMountsFor: ['/data'],
    })

    const error = yield* Schema.decodeUnknownEffect(NixOSConfigurationSchema, {
      onExcessProperty: 'error',
    })({
      custom: {
        restic: { enable: true, repository: '/data/restic', paths: ['/var/lib'] },
      },
    }).pipe(Effect.flip)

    expect(error.message).toContain('paths')

    const emptyRepository = yield* Schema.decodeEffect(NixOSConfigurationSchema, {
      onExcessProperty: 'error',
    })({
      custom: { restic: { enable: true, repository: '' } },
    }).pipe(Effect.flip)

    expect(emptyRepository.message).toContain('restic')
  }),
)

it.effect('NixOSConfigurationSchema rejects an unknown Traefik key', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeUnknownEffect(NixOSConfigurationSchema, {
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

it.effect('NixOSConfigurationSchema defaults router entrypoints to https', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(NixOSConfigurationSchema, {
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

it.effect('NixOSConfigurationSchema rejects non-https router entrypoints', () =>
  Effect.gen(function* () {
    const error = yield* Schema.decodeUnknownEffect(NixOSConfigurationSchema, {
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

it.effect('NixOSConfigurationSchema decodes load balancer passHostHeader', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(NixOSConfigurationSchema, {
      onExcessProperty: 'error',
    })({
      custom: { traefik: { enable: true } },
      services: {
        traefik: {
          dynamicConfigOptions: {
            http: {
              routers: { ai: { rule: 'Host(`ai.example.com`)', service: 'ai' } },
              services: {
                ai: {
                  loadbalancer: {
                    passHostHeader: false,
                    servers: [{ url: 'https://example.com' }],
                  },
                },
              },
            },
          },
        },
      },
    })

    expect(config.services.traefik.dynamicConfigOptions).toEqual({
      http: {
        routers: {
          ai: { rule: 'Host(`ai.example.com`)', service: 'ai', entrypoints: ['https'] },
        },
        services: {
          ai: {
            loadbalancer: {
              passHostHeader: false,
              servers: [{ url: 'https://example.com' }],
            },
          },
        },
      },
    })

    const error = yield* Schema.decodeUnknownEffect(NixOSConfigurationSchema, {
      onExcessProperty: 'error',
    })({
      custom: { traefik: { enable: true } },
      services: {
        traefik: {
          dynamicConfigOptions: {
            http: {
              routers: {},
              services: {
                ai: {
                  loadbalancer: {
                    passHostHeader: 'false',
                    servers: [{ url: 'https://example.com' }],
                  },
                },
              },
            },
          },
        },
      },
    }).pipe(Effect.flip)

    expect(error.message).toContain('passHostHeader')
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

it.effect('HomeManagerConfigurationSchema defaults to injecting access tokens', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(HomeManagerConfigurationSchema, {
      onExcessProperty: 'error',
    })({})

    expect(config).toEqual({ custom: { nix: { injectAccessTokens: true } } })
  }),
)

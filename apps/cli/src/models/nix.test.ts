import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'

import { DarwinSchema, HomeManagerSchema, NixOSSchema } from '#/models/nix.ts'
import { darwinSystemConfig, homeConfig, nixosSystemConfig } from '#/test-support.ts'

it.effect('NixOSSchema decodes the full option surface', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(NixOSSchema, {
      onExcessProperty: 'error',
    })(nixosSystemConfig())

    expect(config.vaultwarden.enable).toBe(false)
    expect(config.traefik.dynamicConfigOptions).toEqual({})
  }),
)

it.effect('NixOSSchema rejects a missing option', () =>
  Effect.gen(function* () {
    const { vaultwarden: _vaultwarden, ...incomplete } = nixosSystemConfig()
    const error = yield* Schema.decodeUnknownEffect(NixOSSchema, {
      onExcessProperty: 'error',
    })(incomplete).pipe(Effect.flip)

    expect(error.message).toContain('vaultwarden')
  }),
)

it.effect('NixOSSchema rejects an unknown Traefik key', () =>
  Effect.gen(function* () {
    const config = nixosSystemConfig()
    const error = yield* Schema.decodeUnknownEffect(NixOSSchema, {
      onExcessProperty: 'error',
    })({
      ...config,
      traefik: {
        enable: true,
        dynamicConfigOptions: {
          http: {
            routers: {},
            services: {},
            middlewares: {},
          },
        },
      },
    }).pipe(Effect.flip)

    expect(error.message).toContain('middlewares')
  }),
)

it.effect('NixOSSchema rejects an incomplete router', () =>
  Effect.gen(function* () {
    const config = nixosSystemConfig()
    const error = yield* Schema.decodeUnknownEffect(NixOSSchema, {
      onExcessProperty: 'error',
    })({
      ...config,
      traefik: {
        enable: true,
        dynamicConfigOptions: {
          http: {
            routers: { hello: { rule: 'Host(`hello.example.com`)', service: 'hello' } },
            services: {},
          },
        },
      },
    }).pipe(Effect.flip)

    expect(error.message).toContain('entrypoints')
  }),
)

it.effect('DarwinSchema decodes its surface and rejects NixOS-only options', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(DarwinSchema, {
      onExcessProperty: 'error',
    })(darwinSystemConfig())

    expect(config.tailscale.advertiseExitNode).toBe(true)

    const error = yield* Schema.decodeUnknownEffect(DarwinSchema, {
      onExcessProperty: 'error',
    })({ ...darwinSystemConfig(), msmtp: { enable: true } }).pipe(Effect.flip)

    expect(error.message).toContain('msmtp')
  }),
)

it.effect('HomeManagerSchema requires both options', () =>
  Effect.gen(function* () {
    const config = yield* Schema.decodeEffect(HomeManagerSchema, {
      onExcessProperty: 'error',
    })(homeConfig())

    expect(config.nix.injectAccessTokens).toBe(true)
    expect(config.ecmascript.globalPackages).toEqual([])

    const error = yield* Schema.decodeUnknownEffect(HomeManagerSchema, {
      onExcessProperty: 'error',
    })({ nix: { injectAccessTokens: true } }).pipe(Effect.flip)

    expect(error.message).toContain('ecmascript')
  }),
)

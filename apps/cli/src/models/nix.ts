import * as Schema from 'effect/Schema'

/**
 * Nix option types the alignment test compares against `nix eval`. The names are
 * normalized, not raw `option.type.name` values: `listOf` carries its element type
 * and the TOML type reports as `either`.
 */
export type NixTypeSignature = 'bool' | 'listOf<str>' | 'toml'

const bool = Schema.Boolean.annotate({ nixType: 'bool' })

const stringList = Schema.Array(Schema.String).annotate({ nixType: 'listOf<str>' })

const TraefikRouterSchema = Schema.Struct({
  rule: Schema.String,
  service: Schema.String,
  entrypoints: Schema.Array(Schema.String),
})

const TraefikServiceSchema = Schema.Struct({
  loadbalancer: Schema.Struct({
    servers: Schema.Array(Schema.Struct({ url: Schema.String })),
  }),
})

/**
 * The `traefik.dynamicConfigOptions` shape written by the tracked example and the
 * private hosts. The option is optional so a host can set `{}`; when `http` is
 * present, the routers and services used by those configurations are required.
 */
export const TraefikDynamicConfigSchema = Schema.Struct({
  http: Schema.optional(
    Schema.Struct({
      routers: Schema.Record(Schema.String, TraefikRouterSchema),
      services: Schema.Record(Schema.String, TraefikServiceSchema),
    }),
  ),
}).annotate({ nixType: 'toml' })

const OpensshSchema = Schema.Struct({
  enable: bool,
})

const TailscaleSchema = Schema.Struct({
  enable: bool,
  advertiseExitNode: bool,
})

const TraefikSchema = Schema.Struct({
  enable: bool,
  dynamicConfigOptions: TraefikDynamicConfigSchema,
})

/** Every NixOS `custom.*` option; no field has a default or may be omitted. */
export const NixOSSchema = Schema.Struct({
  msmtp: Schema.Struct({ enable: bool }),
  openssh: OpensshSchema,
  postgresql: Schema.Struct({ enable: bool }),
  smartd: Schema.Struct({ enable: bool }),
  tailscale: TailscaleSchema,
  traefik: TraefikSchema,
  vaultwarden: Schema.Struct({ enable: bool }),
})

/** Every nix-darwin `custom.*` option; Darwin has no NixOS-only services. */
export const DarwinSchema = Schema.Struct({
  openssh: OpensshSchema,
  tailscale: TailscaleSchema,
  traefik: TraefikSchema,
})

/** Every home-manager `custom.*` option; home files keep only native settings. */
export const HomeManagerSchema = Schema.Struct({
  nix: Schema.Struct({ injectAccessTokens: bool }),
  ecmascript: Schema.Struct({ globalPackages: stringList }),
})

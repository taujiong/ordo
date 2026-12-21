import * as Array from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'

/**
 * The systems the deployment flake can build. The manifest model stays
 * system-agnostic; this blueprint rejects hosts outside these domains.
 */
export const NIX_DARWIN_SYSTEMS = ['aarch64-darwin', 'x86_64-darwin'] as const
export const NIXOS_SYSTEMS = ['aarch64-linux', 'x86_64-linux'] as const
const NIX_SUPPORTED_SYSTEMS = [
  'aarch64-darwin',
  'aarch64-linux',
  'x86_64-darwin',
  'x86_64-linux',
] as const

export const NixDarwinSystemsSchema = Schema.Literals(NIX_DARWIN_SYSTEMS)
export const NixOSSystemsSchema = Schema.Literals(NIXOS_SYSTEMS)
export const NixSupportedSystemsSchema = Schema.Literals(NIX_SUPPORTED_SYSTEMS)

/** A host names a system the deployment flake cannot build. */
export class UnsupportedNixSystemError extends Schema.TaggedError<UnsupportedNixSystemError, {}>()(
  'UnsupportedNixSystemError',
  {
    system: Schema.String,
  },
) {
  override get message() {
    const supported = Array.join(NIX_SUPPORTED_SYSTEMS, ', ')
    return `Unsupported Nix system '${this.system}'. Supported systems are ${supported}.`
  }
}

/** The flake output that holds a Nix-managed host's system configuration. */
export const resolveNixSystemConfigurationAttr = (
  system: string,
): Effect.Effect<'nixosConfigurations' | 'darwinConfigurations', UnsupportedNixSystemError> =>
  Schema.is(NixDarwinSystemsSchema)(system)
    ? Effect.succeed('darwinConfigurations')
    : Schema.is(NixOSSystemsSchema)(system)
      ? Effect.succeed('nixosConfigurations')
      : Effect.fail(UnsupportedNixSystemError.make({ system }))

const boolDefault = (value: boolean) =>
  Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(value)))

const TraefikDynamicConfigSchema = Schema.Struct({
  http: Schema.optional(
    Schema.Struct({
      routers: Schema.Record(
        Schema.String,
        Schema.Struct({
          rule: Schema.String,
          service: Schema.String,
          entrypoints: Schema.Array(Schema.Literals(['https'] as const)).pipe(
            Schema.withDecodingDefault(Effect.succeed(['https'] as const)),
          ),
        }),
      ),
      services: Schema.Record(
        Schema.String,
        Schema.Struct({
          loadbalancer: Schema.Struct({
            passHostHeader: Schema.optional(Schema.Boolean),
            servers: Schema.Array(Schema.Struct({ url: Schema.String })),
          }),
        }),
      ),
    }),
  ),
})

/** Every NixOS host option, mirroring the Nix option tree. */
export const NixOSConfigurationSchema = Schema.Struct({
  custom: Schema.Struct({
    msmtp: Schema.Struct({ enable: boolDefault(true) }).pipe(
      Schema.withDecodingDefault(Effect.succeed({})),
    ),
    openssh: Schema.Struct({ enable: boolDefault(true) }).pipe(
      Schema.withDecodingDefault(Effect.succeed({})),
    ),
    postgresql: Schema.Struct({ enable: boolDefault(false) }).pipe(
      Schema.withDecodingDefault(Effect.succeed({})),
    ),
    restic: Schema.Struct({
      enable: boolDefault(false),
      repository: Schema.NullOr(Schema.NonEmptyString).pipe(
        Schema.withDecodingDefault(Effect.succeed(null)),
      ),
      requiresMountsFor: Schema.Array(Schema.String).pipe(
        Schema.withDecodingDefault(Effect.succeed([])),
      ),
    }).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
    smartd: Schema.Struct({ enable: boolDefault(true) }).pipe(
      Schema.withDecodingDefault(Effect.succeed({})),
    ),
    tailscale: Schema.Struct({
      enable: boolDefault(false),
      advertiseExitNode: boolDefault(false),
    }).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
    traefik: Schema.Struct({ enable: boolDefault(false) }).pipe(
      Schema.withDecodingDefault(Effect.succeed({})),
    ),
    vaultwarden: Schema.Struct({ enable: boolDefault(false) }).pipe(
      Schema.withDecodingDefault(Effect.succeed({})),
    ),
  }).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  services: Schema.Struct({
    traefik: Schema.Struct({
      dynamicConfigOptions: TraefikDynamicConfigSchema.pipe(
        Schema.withDecodingDefault(Effect.succeed({})),
      ),
    }).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  }).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
}).pipe(Schema.withDecodingDefault(Effect.succeed({})))

/** Every nix-darwin host option, mirroring the Nix option tree. */
export const NixDarwinConfigurationSchema = Schema.Struct({
  custom: Schema.Struct({
    openssh: Schema.Struct({ enable: boolDefault(true) }).pipe(
      Schema.withDecodingDefault(Effect.succeed({})),
    ),
    tailscale: Schema.Struct({
      enable: boolDefault(false),
      advertiseExitNode: boolDefault(false),
    }).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
    traefik: Schema.Struct({ enable: boolDefault(false) }).pipe(
      Schema.withDecodingDefault(Effect.succeed({})),
    ),
  }).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  services: Schema.Struct({
    traefik: Schema.Struct({
      dynamicConfigOptions: TraefikDynamicConfigSchema.pipe(
        Schema.withDecodingDefault(Effect.succeed({})),
      ),
    }).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  }).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
}).pipe(Schema.withDecodingDefault(Effect.succeed({})))

/** Every home-manager option, mirroring the Nix option tree. */
export const HomeManagerConfigurationSchema = Schema.Struct({
  custom: Schema.Struct({
    nix: Schema.Struct({
      injectAccessTokens: boolDefault(true),
    }).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  }).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
}).pipe(Schema.withDecodingDefault(Effect.succeed({})))

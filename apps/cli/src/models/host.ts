import * as Effect from 'effect/Effect'
import type * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import type * as SchemaIssue from 'effect/SchemaIssue'

import type { Manifest } from '#/models/manifest.ts'
import { DarwinSchema, HomeManagerSchema, NixOSSchema } from '#/models/nix.ts'
import type { User } from '#/models/user.ts'
import { AccountNameSchema, EmailSchema, UserNameSchema } from '#/utils/common-schemas.ts'

const DARWIN_SYSTEMS = ['aarch64-darwin'] as const
const LINUX_SYSTEMS = ['aarch64-linux', 'x86_64-linux'] as const

export const SUPPORTED_SYSTEMS = [...DARWIN_SYSTEMS, ...LINUX_SYSTEMS] as const

export type SupportedSystem = (typeof SUPPORTED_SYSTEMS)[number]

/** The host's user selection stored in `config/manifest.json`. */
export const HostUserSpecSchema = Schema.Struct({
  person: UserNameSchema,
  name: Schema.optional(AccountNameSchema),
  email: Schema.optional(EmailSchema),
  nixHomeConfigurations: HomeManagerSchema,
})

export type HostUserSpec = typeof HostUserSpecSchema.Type

const LinuxHostSchema = Schema.Struct({
  system: Schema.Literals(LINUX_SYSTEMS),
  nixSystemConfigurations: NixOSSchema,
  user: HostUserSpecSchema,
})

const DarwinHostSchema = Schema.Struct({
  system: Schema.Literals(DARWIN_SYSTEMS),
  nixSystemConfigurations: DarwinSchema,
  user: HostUserSpecSchema,
})

/** The platform-independent host fields, used when `system` is unsupported. */
const HostBaseSchema = Schema.Struct({
  system: Schema.Literals(SUPPORTED_SYSTEMS),
  user: HostUserSpecSchema,
})

const isSystem = <T extends string>(systems: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (systems as ReadonlyArray<string>).includes(value)

const HostUnionSchema = Schema.Union([LinuxHostSchema, DarwinHostSchema])

export type HostData = typeof HostUnionSchema.Type

/**
 * Decode a host with the platform schema selected by `system`. An unsupported
 * system reports the platform-independent fields rather than either platform's
 * options, whose absent or excess keys would be noise.
 */
const decodeHost = (input: unknown): Effect.Effect<HostData, SchemaIssue.Issue> => {
  const system =
    typeof input === 'object' && input !== null
      ? (input as Record<string, unknown>)['system']
      : undefined
  const options = { errors: 'all', onExcessProperty: 'error' } as const

  if (isSystem(LINUX_SYSTEMS, system)) {
    return Schema.decodeUnknownEffect(
      LinuxHostSchema,
      options,
    )(input).pipe(Effect.mapError((error) => error.issue))
  }

  if (isSystem(DARWIN_SYSTEMS, system)) {
    return Schema.decodeUnknownEffect(
      DarwinHostSchema,
      options,
    )(input).pipe(Effect.mapError((error) => error.issue))
  }

  return Schema.decodeUnknownEffect(HostBaseSchema, {
    errors: 'all',
    onExcessProperty: 'ignore',
  })(input).pipe(
    Effect.mapError((error) => error.issue),
    // HostBaseSchema requires a supported `system`, so the success branch is unreachable.
    Effect.flatMap(() => Effect.die(new Error('an unsupported host system decoded'))),
  )
}

/**
 * A host record stored in `config/manifest.json`. The system selects the Nix
 * domain, so a host can only carry the options its platform actually declares.
 *
 * Decoding selects the platform schema from `system` first, so an invalid host
 * reports only the selected platform's issues.
 */
export const HostSchema = Schema.Unknown.pipe(
  Schema.decodeTo(HostUnionSchema, {
    decode: SchemaGetter.transformEffect(decodeHost),
    encode: SchemaGetter.transform((host: HostData) => host as unknown),
  }),
)

/** A decoded host. Expose additional fields through getters when a consumer needs them. */
export class Host {
  private readonly manifest: Manifest
  private readonly data: HostData
  private readonly nameValue: string

  constructor(manifest: Manifest, data: HostData, name: string) {
    this.manifest = manifest
    this.data = data
    this.nameValue = name
  }

  get name(): string {
    return this.nameValue
  }

  get isDarwin(): boolean {
    return isSystem(DARWIN_SYSTEMS, this.data.system)
  }

  /** The flake output that holds this host's system configuration. */
  get nixSystemConfigurationAttr(): 'nixosConfigurations' | 'darwinConfigurations' {
    return this.isDarwin ? 'darwinConfigurations' : 'nixosConfigurations'
  }

  /** The resolved Linux login account: the explicit override or the person. */
  get accountName(): string {
    return this.data.user.name ?? this.data.user.person
  }

  get user(): Option.Option<User> {
    return this.manifest.resolveUser(this.data.user.person)
  }
}

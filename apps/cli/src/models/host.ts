import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Predicate from 'effect/Predicate'
import * as Record from 'effect/Record'
import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import type * as SchemaIssue from 'effect/SchemaIssue'

import {
  NixDarwinConfigurationSchema,
  NixDarwinSystemsSchema,
  NixHomeManagerConfigurationSchema,
  NixLinuxConfigurationSchema,
  NixLinuxSystemsSchema,
  NixSupportedSystemsSchema,
} from '#/blueprints/nix.ts'
import type { User } from '#/models/user.ts'
import { EmailSchema, UserNameSchema } from '#/utils/common-schemas.ts'

/** The host's user selection stored in `config/manifest.yaml`. */
export const HostUserSpecSchema = Schema.Struct({
  person: UserNameSchema,
  name: Schema.optional(UserNameSchema),
  email: Schema.optional(EmailSchema),
  nixHomeConfigurations: NixHomeManagerConfigurationSchema,
})

const LinuxHostSchema = Schema.Struct({
  system: NixLinuxSystemsSchema,
  nixHostConfigurations: NixLinuxConfigurationSchema,
  user: HostUserSpecSchema,
})

const DarwinHostSchema = Schema.Struct({
  system: NixDarwinSystemsSchema,
  nixHostConfigurations: NixDarwinConfigurationSchema,
  user: HostUserSpecSchema,
})

/** The platform-independent host fields, used when `system` is unsupported. */
const HostBaseSchema = Schema.Struct({
  system: NixSupportedSystemsSchema,
  user: HostUserSpecSchema,
})

const HostUnionSchema = Schema.Union([LinuxHostSchema, DarwinHostSchema])
export type HostData = typeof HostUnionSchema.Type

/**
 * Decode a host with the platform schema selected by `system`. An unsupported
 * system reports the platform-independent fields rather than either platform's
 * options, whose absent or excess keys would be noise.
 */
const decodeHost = (input: unknown): Effect.Effect<HostData, SchemaIssue.Issue> => {
  const system = Predicate.isObject(input) ? input['system'] : undefined
  const options = { errors: 'all', onExcessProperty: 'error' } as const

  if (Schema.is(NixLinuxSystemsSchema)(system)) {
    return Schema.decodeUnknownEffect(
      LinuxHostSchema,
      options,
    )(input).pipe(Effect.mapError((error) => error.issue))
  }

  if (Schema.is(NixDarwinSystemsSchema)(system)) {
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
 * A host record stored in `config/manifest.yaml`. The system selects the Nix
 * domain, so a host can only carry the options its platform actually declares.
 *
 * Decoding selects the platform schema from `system` first, so an invalid host
 * reports only the selected platform's issues.
 */
export const HostSchema = Schema.Unknown.pipe(
  Schema.decodeTo(HostUnionSchema, {
    decode: SchemaGetter.transformEffect(decodeHost),
    encode: SchemaGetter.transform((host: unknown) => host as typeof HostUnionSchema.Encoded),
  }),
)

/** A decoded host with its user resolved against the user registry. */
export class Host {
  private readonly data: HostData
  private readonly nameValue: string
  private readonly userValue: User

  private constructor(name: string, data: HostData, user: User) {
    this.nameValue = name
    this.data = data
    this.userValue = user
  }

  static fromManifest(name: string, data: HostData, users: Readonly<Record<string, User>>): Host {
    const person = Option.getOrThrow(Record.get(users, data.user.person))
    const user = person.withOverrides({ name: data.user.name, email: data.user.email })

    return new Host(name, data, user)
  }

  get name(): string {
    return this.nameValue
  }

  get system(): HostData['system'] {
    return this.data.system
  }

  get nixHostConfigurations(): HostData['nixHostConfigurations'] {
    return this.data.nixHostConfigurations
  }

  get nixHomeConfigurations(): HostData['user']['nixHomeConfigurations'] {
    return this.data.user.nixHomeConfigurations
  }

  get user(): User {
    return this.userValue
  }
}

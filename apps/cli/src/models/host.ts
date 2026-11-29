import * as Schema from 'effect/Schema'

import { AccountNameSchema, EmailSchema, UserNameSchema } from '#/utils/common-schemas.ts'

export const SUPPORTED_SYSTEMS = ['aarch64-darwin', 'aarch64-linux', 'x86_64-linux'] as const

export type SupportedSystem = (typeof SUPPORTED_SYSTEMS)[number]

/** The host's user selection stored in `config/manifest.json`. */
export const HostUserSpecSchema = Schema.Struct({
  person: UserNameSchema,
  name: Schema.optional(AccountNameSchema),
  email: Schema.optional(EmailSchema),
})

export type HostUserSpec = typeof HostUserSpecSchema.Type

/** The host record stored in `config/manifest.json`. */
export const HostSchema = Schema.Struct({
  system: Schema.Literals(SUPPORTED_SYSTEMS),
  user: HostUserSpecSchema,
})

export type HostData = typeof HostSchema.Type

/** A host record with its manifest key attached by the resolved manifest. */
export type Host = HostData & {
  readonly name: string
}

import * as Schema from 'effect/Schema'

import { EmailSchema, SshPublicKeySchema, UserNameSchema } from '#/utils/common-schemas.ts'

/** The user record stored in `config/manifest.json`. */
export const UserSchema = Schema.Struct({
  email: EmailSchema,
  sshPublicKey: SshPublicKeySchema,
  authorizedUsers: Schema.Array(UserNameSchema),
})

export type UserData = typeof UserSchema.Type

/** A user record with its manifest key attached by the resolved manifest. */
export type User = UserData & {
  readonly name: string
}

import * as Schema from 'effect/Schema'

import { EmailSchema, SshPublicKeySchema, UserNameSchema } from '#/utils/common-schemas.ts'

/** The user record stored in `config/manifest.json`. */
export const UserSchema = Schema.Struct({
  email: EmailSchema,
  sshPublicKey: SshPublicKeySchema,
  authorizedUsers: Schema.Array(UserNameSchema),
})

export type UserData = typeof UserSchema.Type

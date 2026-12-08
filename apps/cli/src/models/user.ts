import * as Schema from 'effect/Schema'

import { EmailSchema, SshPublicKeySchema, UserNameSchema } from '#/utils/common-schemas.ts'

/** The user record stored in `config/manifest.json`. */
export const UserSchema = Schema.Struct({
  email: EmailSchema,
  sshPublicKey: SshPublicKeySchema,
  authorizedUsers: Schema.Array(UserNameSchema),
})

export type UserData = typeof UserSchema.Type

/** A decoded user. Expose additional fields through getters when a consumer needs them. */
export class User {
  private readonly nameValue: string

  constructor(name: string) {
    this.nameValue = name
  }

  get name(): string {
    return this.nameValue
  }
}

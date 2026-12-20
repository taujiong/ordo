import * as Array from 'effect/Array'
import * as Option from 'effect/Option'
import * as Record from 'effect/Record'
import * as Schema from 'effect/Schema'

import {
  AgeRecipientSchema,
  Ed25519SshPublicKeySchema,
  EmailSchema,
  UserNameSchema,
} from '#/utils/common-schemas.ts'

/** The user record stored in `config/manifest.yaml`. */
export const UserSchema = Schema.Struct({
  email: EmailSchema,
  sshPublicKey: Ed25519SshPublicKeySchema,
  ageRecipient: AgeRecipientSchema,
  authorizedUsers: Schema.Array(UserNameSchema),
})

export type UserData = typeof UserSchema.Type

/** A resolved user: a person record, optionally with host account overrides applied. */
export class User {
  private readonly personValue: string
  private readonly nameValue: string
  private readonly emailValue: string
  private readonly sshPublicKeyValue: string
  private readonly ageRecipientValue: string
  private readonly authorizedSshKeysValue: ReadonlyArray<string>

  private constructor(
    person: string,
    name: string,
    email: string,
    sshPublicKey: string,
    ageRecipient: string,
    authorizedSshKeys: ReadonlyArray<string>,
  ) {
    this.personValue = person
    this.nameValue = name
    this.emailValue = email
    this.sshPublicKeyValue = sshPublicKey
    this.ageRecipientValue = ageRecipient
    this.authorizedSshKeysValue = authorizedSshKeys
  }

  /** Build a complete user from its manifest record and the user registry. */
  static fromManifest(
    person: string,
    data: UserData,
    users: Readonly<Record<string, UserData>>,
  ): User {
    const authorizedSshKeys = Array.map(
      data.authorizedUsers,
      (name) => Option.getOrThrow(Record.get(users, name)).sshPublicKey,
    )

    return new User(
      person,
      person,
      data.email,
      data.sshPublicKey,
      data.ageRecipient,
      [...new Set([data.sshPublicKey, ...authorizedSshKeys])],
    )
  }

  /** Apply a host's account and contact overrides to this user. */
  withOverrides(overrides: {
    readonly name?: string | undefined
    readonly email?: string | undefined
  }): User {
    return new User(
      this.personValue,
      overrides.name ?? this.nameValue,
      overrides.email ?? this.emailValue,
      this.sshPublicKeyValue,
      this.ageRecipientValue,
      this.authorizedSshKeysValue,
    )
  }

  get person(): string {
    return this.personValue
  }

  get name(): string {
    return this.nameValue
  }

  get email(): string {
    return this.emailValue
  }

  get sshPublicKey(): string {
    return this.sshPublicKeyValue
  }

  get ageRecipient(): string {
    return this.ageRecipientValue
  }

  get authorizedSshKeys(): ReadonlyArray<string> {
    return this.authorizedSshKeysValue
  }
}

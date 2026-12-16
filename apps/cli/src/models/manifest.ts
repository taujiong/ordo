import * as Array from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Order from 'effect/Order'
import * as Predicate from 'effect/Predicate'
import * as Record from 'effect/Record'
import * as Schema from 'effect/Schema'
import * as SchemaIssue from 'effect/SchemaIssue'
import * as String_ from 'effect/String'

import { HomeSchema } from '#/models/home.ts'
import { Host, HostSchema } from '#/models/host.ts'
import { StaticSchema } from '#/models/static.ts'
import { User, UserSchema } from '#/models/user.ts'
import { HostNameSchema, UserNameSchema } from '#/utils/common-schemas.ts'

const ManifestIssueSchema = Schema.Struct({
  path: Schema.String,
  message: Schema.String,
})

type ManifestIssue = typeof ManifestIssueSchema.Type

/** Why a manifest could not be decoded, with one issue per invalid location. */
export class ManifestDecodeError extends Schema.TaggedError<ManifestDecodeError, {}>()(
  'ManifestDecodeError',
  { issues: Schema.NonEmptyArray(ManifestIssueSchema) },
) {
  override get message() {
    return Array.join(
      Array.map(this.issues, (issue) =>
        issue.path === '' ? issue.message : `${issue.path}: ${issue.message}`,
      ),
      '\n',
    )
  }
}

const ManifestSchema = Schema.Struct({
  home: HomeSchema,
  static: StaticSchema,
  hosts: Schema.Record(HostNameSchema, HostSchema),
  users: Schema.Record(UserNameSchema, UserSchema),
})

export type ManifestData = typeof ManifestSchema.Type

const SAFE_PATH_SEGMENT = /^[A-Za-z0-9_-]+$/

const formatPath = (segments: ReadonlyArray<PropertyKey>): string => {
  let result = ''

  for (const segment of segments) {
    if (Predicate.isNumber(segment)) {
      result += `[${segment}]`
      continue
    }

    const key = String(segment)
    const rendered = SAFE_PATH_SEGMENT.test(key)
      ? key
      : `["${String_.replaceAll('"', '\\"')(String_.replaceAll('\\', '\\\\')(key))}"]`

    if (result === '') {
      result = rendered
    } else if (String_.startsWith('[')(rendered)) {
      result += rendered
    } else {
      result += `.${rendered}`
    }
  }

  return result
}

const standardSchemaFormatter = SchemaIssue.makeFormatterStandardSchemaV1()

const schemaIssues = (error: Schema.SchemaError): ReadonlyArray<ManifestIssue> =>
  Array.map(standardSchemaFormatter(error.issue).issues, (issue) => ({
    path: formatPath(
      Array.map(
        issue.path ?? [],
        (segment) =>
          (Predicate.isObject(segment) && 'key' in segment ? segment.key : segment) as PropertyKey,
      ),
    ),
    message: issue.message,
  }))

const toDecodeError = (error: Schema.SchemaError): ManifestDecodeError => {
  const issues = schemaIssues(error)
  return ManifestDecodeError.make({
    issues: [Option.getOrThrow(Array.head(issues)), ...Array.drop(1)(issues)],
  })
}

/** User references that structural decoding cannot see, sorted for deterministic output. */
const referenceIssues = (data: ManifestData): ReadonlyArray<ManifestIssue> => {
  const issues: ManifestIssue[] = []
  const hosts = Array.sortWith(Record.toEntries(data.hosts), ([name]) => name, Order.String)
  const users = Array.sortWith(Record.toEntries(data.users), ([name]) => name, Order.String)

  for (const [index, admin] of data.home.admins.entries()) {
    if (!Record.has(data.users, admin)) {
      issues.push({
        path: formatPath(['home', 'admins', index]),
        message: `Unknown user '${admin}'`,
      })
    }
  }

  for (const [hostName, host] of hosts) {
    const person = host.user.person
    if (!Record.has(data.users, person)) {
      issues.push({
        path: formatPath(['hosts', hostName, 'user', 'person']),
        message: `Unknown user '${person}'`,
      })
    }
  }

  for (const [userName, user] of users) {
    for (const [index, authorized] of user.authorizedUsers.entries()) {
      if (!Record.has(data.users, authorized)) {
        issues.push({
          path: formatPath(['users', userName, 'authorizedUsers', index]),
          message: `Unknown user '${authorized}'`,
        })
      }
    }
  }

  return issues
}

/** Decoded manifest data. Expose additional fields through getters when a consumer needs them. */
export class Manifest {
  private readonly data: ManifestData
  private readonly users: Readonly<Record<string, User>>
  private readonly hosts: Readonly<Record<string, Host>>

  private constructor(data: ManifestData) {
    this.data = data
    this.users = Record.map(data.users, (user, name) => User.fromManifest(name, user, data.users))
    // Reference validation proved every referenced person is a key of users.
    this.hosts = Record.map(data.hosts, (host, name) => Host.fromManifest(name, host, this.users))
  }

  static fromUnknown(input: unknown): Effect.Effect<Manifest, ManifestDecodeError> {
    return Schema.decodeUnknownEffect(ManifestSchema, {
      errors: 'all',
      onExcessProperty: 'error',
    })(input).pipe(
      Effect.mapError(toDecodeError),
      Effect.flatMap((data) => {
        const issues = referenceIssues(data)

        return Array.isReadonlyArrayNonEmpty(issues)
          ? Effect.fail(ManifestDecodeError.make({ issues }))
          : Effect.succeed(new Manifest(data))
      }),
    )
  }

  /** The decoded source used by the nix.json, tofu.json, and .sops.yaml renderers. */
  get source(): ManifestData {
    return this.data
  }

  get hostNames(): ReadonlyArray<string> {
    return Array.sort(Record.keys(this.hosts), Order.String)
  }

  /** Model-level lookup. The Option is confined to services and tests. */
  resolveHost(name: string): Option.Option<Host> {
    return Record.get(this.hosts, name)
  }

  /** Model-level lookup. The Option is confined to services and tests. */
  resolveUser(name: string): Option.Option<User> {
    return Record.get(this.users, name)
  }
}

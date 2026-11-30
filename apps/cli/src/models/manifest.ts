import * as Array from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Order from 'effect/Order'
import * as Record from 'effect/Record'
import * as Result from 'effect/Result'
import * as Schema from 'effect/Schema'
import * as SchemaIssue from 'effect/SchemaIssue'
import * as String_ from 'effect/String'

import { HomeSchema } from '#/models/home.ts'
import type { Home } from '#/models/home.ts'
import { HostSchema } from '#/models/host.ts'
import type { Host } from '#/models/host.ts'
import { StaticSchema } from '#/models/static.ts'
import type { Static } from '#/models/static.ts'
import { UserSchema } from '#/models/user.ts'
import type { User } from '#/models/user.ts'
import { HostNameSchema, UserNameSchema } from '#/utils/common-schemas.ts'

export const ManifestIssueSchema = Schema.Struct({
  path: Schema.String,
  message: Schema.String,
})

export type ManifestIssue = typeof ManifestIssueSchema.Type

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

export const ManifestSchema = Schema.Struct({
  home: HomeSchema,
  static: StaticSchema,
  hosts: Schema.Record(Schema.String, HostSchema),
  users: Schema.Record(Schema.String, UserSchema),
})

export type ManifestData = typeof ManifestSchema.Type

const SAFE_PATH_SEGMENT = /^[A-Za-z0-9_-]+$/

const formatPath = (segments: ReadonlyArray<PropertyKey>): string => {
  let result = ''

  for (const segment of segments) {
    if (typeof segment === 'number') {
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
      Array.map(issue.path ?? [], (segment) =>
        typeof segment === 'object' && segment !== null && 'key' in segment ? segment.key : segment,
      ),
    ),
    message: issue.message,
  }))

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const checkName = (name: string, schema: typeof HostNameSchema): string | undefined => {
  const result = Schema.decodeResult(schema)(name)
  return Result.isFailure(result) ? result.failure.message : undefined
}

const nameIssues = (
  value: unknown,
  schema: typeof HostNameSchema,
  parent: string,
): ReadonlyArray<ManifestIssue> => {
  if (!isRecord(value)) return []

  return Array.flatMap(Record.keys(value), (name) => {
    const message = checkName(name, schema)
    return message === undefined ? [] : [{ path: formatPath([parent, name]), message }]
  })
}

/** Validates only the host and user record keys, independent of the value schemas. */
export const manifestNameIssues = (input: unknown): ReadonlyArray<ManifestIssue> => {
  if (!isRecord(input)) return []

  return [
    ...nameIssues(input['hosts'], HostNameSchema, 'hosts'),
    ...nameIssues(input['users'], UserNameSchema, 'users'),
  ]
}

const dedupeIssues = (issues: ReadonlyArray<ManifestIssue>): ReadonlyArray<ManifestIssue> =>
  Array.dedupeWith(
    issues,
    (left, right) => left.path === right.path && left.message === right.message,
  )

const failDecode = (issues: ReadonlyArray<ManifestIssue>) =>
  Effect.fail(
    ManifestDecodeError.make({
      issues: [Option.getOrThrow(Array.head(issues)), ...Array.drop(1)(issues)],
    }),
  )

/** Pure manifest data. Relational checks and file locations live in the services. */
export class Manifest {
  readonly home: Home
  readonly static: Static
  readonly users: Readonly<Record<string, User>>
  readonly hosts: Readonly<Record<string, Host>>

  private constructor(input: {
    readonly home: Home
    readonly static: Static
    readonly users: Readonly<Record<string, User>>
    readonly hosts: Readonly<Record<string, Host>>
  }) {
    this.home = input.home
    this.static = input.static
    this.users = input.users
    this.hosts = input.hosts
  }

  static fromUnknown(input: unknown): Effect.Effect<Manifest, ManifestDecodeError> {
    return Effect.gen(function* () {
      const nameIssues = manifestNameIssues(input)
      const result = Schema.decodeUnknownResult(ManifestSchema, {
        errors: 'all',
        onExcessProperty: 'error',
      })(input)

      if (Result.isFailure(result)) {
        return yield* failDecode(dedupeIssues([...nameIssues, ...schemaIssues(result.failure)]))
      }

      if (nameIssues.length > 0) {
        return yield* failDecode(nameIssues)
      }

      return Manifest.build(result.success)
    })
  }

  resolveHost(name: string): Option.Option<Host> {
    return Record.get(this.hosts, name)
  }

  resolveUser(name: string): Option.Option<User> {
    return Record.get(this.users, name)
  }

  get hostNames(): ReadonlyArray<string> {
    return Array.sort(Record.keys(this.hosts), Order.String)
  }

  private static build(data: ManifestData): Manifest {
    // `Object.fromEntries` creates own properties, so a `__proto__` key stays data
    // instead of replacing the registry prototype.
    const users: Readonly<Record<string, User>> = Record.fromEntries(
      Array.map(
        Record.toEntries(data.users),
        ([name, user]) =>
          [
            name,
            {
              name,
              email: user.email,
              sshPublicKey: user.sshPublicKey,
              authorizedUsers: user.authorizedUsers,
            },
          ] as const,
      ),
    )

    // Copy every host field: Nix reads the raw JSON, so a dropped field would make
    // the CLI model and the rendered configuration disagree.
    const hosts: Readonly<Record<string, Host>> = Record.fromEntries(
      Array.map(Record.toEntries(data.hosts), ([name, host]) => [name, { ...host, name }] as const),
    )

    return new Manifest({
      home: data.home,
      static: data.static,
      users,
      hosts,
    })
  }
}

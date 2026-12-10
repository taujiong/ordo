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

export const ManifestSchema = Schema.Struct({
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

/** Decoded manifest data. Expose additional fields through getters when a consumer needs them. */
export class Manifest {
  private readonly data: ManifestData

  private constructor(data: ManifestData) {
    this.data = data
  }

  static fromUnknown(input: unknown): Effect.Effect<Manifest, ManifestDecodeError> {
    return Schema.decodeUnknownEffect(ManifestSchema, {
      errors: 'all',
      onExcessProperty: 'error',
    })(input).pipe(
      Effect.mapBoth({
        onFailure: toDecodeError,
        onSuccess: (data) => new Manifest(data),
      }),
    )
  }

  get hostNames(): ReadonlyArray<string> {
    return Array.sort(Record.keys(this.data.hosts), Order.String)
  }

  resolveHost(name: string): Option.Option<Host> {
    return Option.map(Record.get(this.data.hosts, name), (host) => new Host(this, host, name))
  }

  resolveUser(name: string): Option.Option<User> {
    return Option.map(Record.get(this.data.users, name), () => new User(name))
  }
}

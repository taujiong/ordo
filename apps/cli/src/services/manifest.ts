import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'

import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'
import {
  formatManifestIssues,
  isNonBlank,
  isValidDomain,
  isValidTimeZone,
  manifestHostNames,
  validateManifest,
} from '#/utils/manifest.ts'

export const SUPPORTED_SYSTEMS = ['aarch64-darwin', 'aarch64-linux', 'x86_64-linux'] as const

const HostUserSchema = Schema.Struct({
  person: Schema.String,
  name: Schema.optional(Schema.String),
  email: Schema.optional(Schema.String),
})

const HostSchema = Schema.Struct({
  system: Schema.Literals(SUPPORTED_SYSTEMS),
  user: HostUserSchema,
})

const UserSchema = Schema.Struct({
  email: Schema.String,
  sshPublicKey: Schema.String,
  authorizedUsers: Schema.Array(Schema.String),
})

const TimeZone = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) =>
      isValidTimeZone(value) ? undefined : 'expected an IANA time zone',
    ),
  ),
)

const Domain = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) =>
      isValidDomain(value) ? undefined : 'expected a lowercase DNS name with at least one dot',
    ),
  ),
)

const NonBlank = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) =>
      isNonBlank(value) ? undefined : 'expected a non-empty value',
    ),
  ),
)

const StarttlsPort = Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: 65535 })))

export const ManifestSchema = Schema.Struct({
  home: Schema.Struct({
    timeZone: TimeZone,
  }),
  static: Schema.Struct({
    network: Schema.Struct({
      domain: Domain,
    }),
    smtp: Schema.Struct({
      host: NonBlank,
      user: NonBlank,
      starttlsPort: StarttlsPort,
    }),
  }),
  hosts: Schema.Record(Schema.String, HostSchema),
  users: Schema.Record(Schema.String, UserSchema),
})

export type ManifestData = typeof ManifestSchema.Type

export class ManifestUnreadable extends Schema.TaggedError<ManifestUnreadable, {}>()(
  'ManifestUnreadable',
  {
    path: Schema.String,
    cause: Schema.ErrorInstance(),
  },
) {
  override get message() {
    return `Failed to read the manifest at ${this.path}:\n  ${this.cause.message}`
  }
}

export class ManifestInvalid extends Schema.TaggedError<ManifestInvalid, {}>()('ManifestInvalid', {
  path: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `Invalid manifest at ${this.path}:\n  ${this.reason}`
  }
}

export type ManifestError = ManifestUnreadable | ManifestInvalid

export interface ManifestApi {
  readonly hosts: Effect.Effect<ReadonlyArray<string>, WorkspaceNotFound | ManifestError>
}

/** Parses `config/manifest.json` text strictly: unknown properties are errors. */
const decodeManifest = (text: string) =>
  Schema.decodeEffect(Schema.fromJsonString(ManifestSchema), {
    errors: 'all',
    onExcessProperty: 'error',
  })(text)

export class Manifest extends Context.Service<Manifest, ManifestApi>()(
  '@ordo/cli/services/manifest',
) {}

export const ManifestLive = Layer.effect(
  Manifest,
  Effect.gen(function* () {
    const workspace = yield* Workspace
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const readHosts = Effect.gen(function* () {
      const root = yield* workspace.root
      const file = path.join(root, 'config', 'manifest.json')
      const text = yield* fs
        .readFileString(file)
        .pipe(Effect.mapError((cause) => ManifestUnreadable.make({ path: file, cause })))
      const manifest = yield* decodeManifest(text).pipe(
        Effect.mapError((cause) => ManifestInvalid.make({ path: file, reason: cause.message })),
      )

      const issues = validateManifest(manifest)
      if (issues.length > 0) {
        return yield* ManifestInvalid.make({ path: file, reason: formatManifestIssues(issues) })
      }

      return manifestHostNames(manifest)
    })

    const hosts = yield* Effect.cached(readHosts)

    return Manifest.of({ hosts })
  }),
)

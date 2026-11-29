import * as Array from 'effect/Array'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Order from 'effect/Order'
import * as Path from 'effect/Path'
import * as Record from 'effect/Record'
import * as Schema from 'effect/Schema'

import { Manifest } from '#/models/manifest.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'
import { ValidationIssueSchema, formatValidationIssues } from '#/utils/validate.ts'
import type { ValidationIssue } from '#/utils/validate.ts'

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
  issues: Schema.Array(ValidationIssueSchema),
}) {
  override get message() {
    return `Invalid manifest at ${this.path}:\n${this.reason}`
  }
}

export type ManifestError = ManifestUnreadable | ManifestInvalid

export interface ManifestApi {
  readonly manifest: Effect.Effect<Manifest, WorkspaceNotFound | ManifestError>
  readonly validate: (
    manifest: Manifest,
  ) => Effect.Effect<ReadonlyArray<ValidationIssue>, WorkspaceNotFound>
}

export class ManifestService extends Context.Service<ManifestService, ManifestApi>()(
  '@ordo/cli/services/manifest/ManifestService',
) {}

type ManifestReferenceIssue = ValidationIssue & { readonly path: string }

const validateReferences = (manifest: Manifest): ReadonlyArray<ManifestReferenceIssue> => {
  const issues: Array<ManifestReferenceIssue> = []
  const userNames = Array.sort(Record.keys(manifest.users), Order.String)

  if (manifest.hostNames.length === 0) {
    issues.push({
      code: 'manifest-invalid',
      path: 'hosts',
      message: 'defines no hosts, so no configuration can be rendered',
    })
  }

  if (userNames.length === 0) {
    issues.push({
      code: 'manifest-invalid',
      path: 'users',
      message: 'defines no users, so no host can resolve its user',
    })
  }

  // The empty-users case is reported once above; repeating it per host would bury the cause.
  if (userNames.length > 0) {
    for (const name of manifest.hostNames) {
      const host = Option.getOrThrow(manifest.resolveHost(name))

      if (Option.isNone(manifest.resolveUser(host.user.person))) {
        issues.push({
          code: 'manifest-invalid',
          path: `hosts.${host.name}.user.person`,
          message: `'${host.user.person}' is not defined in users`,
        })
      }
    }
  }

  for (const name of userNames) {
    const user = Option.getOrThrow(Record.get(manifest.users, name))

    Array.forEach(user.authorizedUsers, (authorized, index) => {
      if (Option.isSome(manifest.resolveUser(authorized))) return

      issues.push({
        code: 'manifest-invalid',
        path: `users.${name}.authorizedUsers[${index}]`,
        message: `'${authorized}' is not defined in users`,
      })
    })
  }

  return issues
}

export const ManifestLive = Layer.effect(
  ManifestService,
  Effect.gen(function* () {
    const workspace = yield* Workspace
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const manifestPath = Effect.map(workspace.configRoot, (configRoot) =>
      path.join(configRoot, 'manifest.json'),
    )

    const toValidationIssue = (
      file: string,
      issue: { readonly path: string; readonly message: string },
    ): ValidationIssue => ({
      code: 'manifest-invalid',
      path: issue.path === '' ? file : `${file}#${issue.path}`,
      message: issue.message,
    })

    const invalidManifest = (
      file: string,
      issues: ReadonlyArray<ValidationIssue>,
    ): ManifestInvalid =>
      ManifestInvalid.make({ path: file, reason: formatValidationIssues(issues), issues })

    const readManifest = Effect.gen(function* () {
      const file = yield* manifestPath
      const text = yield* fs
        .readFileString(file)
        .pipe(Effect.mapError((cause) => ManifestUnreadable.make({ path: file, cause })))

      const parsed = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(text).pipe(
        Effect.mapError((cause) =>
          invalidManifest(file, [toValidationIssue(file, { path: '', message: cause.message })]),
        ),
      )

      return yield* Manifest.fromUnknown(parsed).pipe(
        Effect.mapError((cause) =>
          invalidManifest(
            file,
            Array.map(cause.issues, (issue) => toValidationIssue(file, issue)),
          ),
        ),
      )
    })

    const manifest = yield* Effect.cached(readManifest)

    const validate = (manifest: Manifest) =>
      Effect.map(manifestPath, (file) =>
        Array.map(validateReferences(manifest), (issue) => ({
          ...issue,
          path: `${file}#${issue.path}`,
        })),
      )

    return ManifestService.of({ manifest, validate })
  }),
)

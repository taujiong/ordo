import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as Predicate from 'effect/Predicate'
import * as Schema from 'effect/Schema'
import { parse } from 'yaml'

import { Manifest } from '#/models/manifest.ts'
import { WorkspaceService } from '#/services/workspace.ts'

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
    return `Invalid manifest at ${this.path}:\n${this.reason}`
  }
}

/** The workspace root failed, so the manifest location is unknown; `cause` carries the failure. */
export class ManifestNotFound extends Schema.TaggedError<ManifestNotFound, {}>()(
  'ManifestNotFound',
  {
    cause: Schema.ErrorInstance(),
  },
) {
  override get message() {
    return `Failed to locate the manifest:\n  ${this.cause.message}`
  }
}

export type ManifestError = ManifestUnreadable | ManifestInvalid | ManifestNotFound

export interface ManifestApi {
  readonly resolveManifest: Effect.Effect<Manifest, ManifestError>
}

export class ManifestService extends Context.Service<ManifestService, ManifestApi>()(
  '@ordo/cli/services/manifest/ManifestService',
) {}

export const ManifestLive = Layer.effect(
  ManifestService,
  Effect.gen(function* () {
    const workspaceService = yield* WorkspaceService
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const manifestPath = workspaceService.configRoot.pipe(
      Effect.mapBoth({
        onFailure: (cause) => ManifestNotFound.make({ cause }),
        onSuccess: (configRoot) => path.join(configRoot, 'manifest.yaml'),
      }),
    )

    const readManifest = Effect.gen(function* () {
      const file = yield* manifestPath
      const text = yield* fileSystem
        .readFileString(file)
        .pipe(Effect.mapError((cause) => ManifestUnreadable.make({ path: file, cause })))

      const parsed = yield* Effect.try({
        try: () => parse(text),
        catch: (cause) =>
          ManifestInvalid.make({
            path: file,
            reason: Predicate.isError(cause) ? cause.message : String(cause),
          }),
      })

      return yield* Manifest.fromUnknown(parsed).pipe(
        Effect.mapError((cause) => ManifestInvalid.make({ path: file, reason: cause.message })),
      )
    })

    // Decode the manifest once; every accessor reuses the same value.
    const resolveManifest = yield* Effect.cached(readManifest)

    return ManifestService.of({ resolveManifest })
  }),
)

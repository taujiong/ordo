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
import * as Stream from 'effect/Stream'

import { TOFU_STAGES } from '#/blueprints/tofu.ts'
import type { SecretLocator } from '#/blueprints/secret.ts'
import type { Manifest } from '#/models/manifest.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunOptions } from '#/services/command-runner.ts'
import { ManifestService } from '#/services/manifest.ts'
import { WorkspaceService } from '#/services/workspace.ts'
import { HostNameSchema, UserNameSchema } from '#/utils/common-schemas.ts'

/** A secret payload could not be parsed as a flat string map. */
export class SecretParseError extends Schema.TaggedError<SecretParseError, {}>()(
  'SecretParseError',
  {
    location: Schema.String,
    reason: Schema.String,
  },
) {
  override get message() {
    return `Failed to parse the secrets at ${this.location}:\n  ${this.reason}`
  }
}

/** A dependency failed while accessing one secret location; `cause` carries the failure. */
export class SecretAccessError extends Schema.TaggedError<SecretAccessError, {}>()(
  'SecretAccessError',
  {
    location: Schema.String,
    cause: Schema.ErrorInstance(),
  },
) {
  override get message() {
    return `Failed to access the secrets at ${this.location}:\n  ${this.cause.message}`
  }
}

export type SecretStoreError = SecretParseError | SecretAccessError

export interface SecretStoreApi {
  /** Human-readable location for diagnostics, such as the relative secret file path. */
  readonly location: (locator: SecretLocator) => string
  readonly exists: (locator: SecretLocator) => Effect.Effect<boolean, SecretAccessError>
  readonly read: (
    locator: SecretLocator,
  ) => Effect.Effect<Readonly<Record<string, string>>, SecretStoreError>
  /** Merges `values` into the current contents and writes the whole location in place. */
  readonly write: (
    locator: SecretLocator,
    values: Readonly<Record<string, string>>,
  ) => Effect.Effect<void, SecretStoreError>
}

export class SecretStore extends Context.Service<SecretStore, SecretStoreApi>()(
  '@ordo/cli/services/secret-store/SecretStore',
) {}

/** The workspace-relative secret file for a locator, under `config/secrets`. */
const secretFile = (locator: SecretLocator): string => {
  switch (locator.kind) {
    case 'host':
      return `hosts/${locator.key}.yaml`
    case 'user':
      return `users/${locator.key}.yaml`
    case 'tofu':
      return `tofu/${locator.key}.yaml`
  }
}

/** Validates the locator before any filesystem access and returns its relative file. */
const resolveLocation = (locator: SecretLocator): Effect.Effect<string> => {
  switch (locator.kind) {
    case 'host':
      return Option.isSome(Schema.decodeOption(HostNameSchema)(locator.key))
        ? Effect.succeed(secretFile(locator))
        : Effect.die(new Error(`Invalid host name in a secret locator: '${locator.key}'`))
    case 'user':
      return Option.isSome(Schema.decodeOption(UserNameSchema)(locator.key))
        ? Effect.succeed(secretFile(locator))
        : Effect.die(new Error(`Invalid user name in a secret locator: '${locator.key}'`))
    case 'tofu':
      return Option.isSome(Schema.decodeOption(Schema.Literals(TOFU_STAGES))(locator.key))
        ? Effect.succeed(secretFile(locator))
        : Effect.die(new Error(`Invalid tofu stage in a secret locator: '${locator.key}'`))
  }
}

const recipientsFor = (manifest: Manifest, locator: SecretLocator): ReadonlyArray<string> => {
  switch (locator.kind) {
    case 'host':
      return [Option.getOrThrow(manifest.resolveHost(locator.key)).user.ageRecipient]
    case 'user':
      return [Option.getOrThrow(manifest.resolveUser(locator.key)).ageRecipient]
    case 'tofu': {
      const recipients = Array.map(
        manifest.source.home.admins,
        (admin) => Option.getOrThrow(manifest.resolveUser(admin)).ageRecipient,
      )

      return Array.sort(Array.dedupe(recipients), Order.String)
    }
  }
}

export const SecretStoreLive = Layer.effect(
  SecretStore,
  Effect.gen(function* () {
    const workspaceService = yield* WorkspaceService
    const manifestService = yield* ManifestService
    const commandRunner = yield* CommandRunner
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const resolvePath = (root: string, location: string) =>
      path.join(root, 'config/secrets', location)

    const runSops = (args: ReadonlyArray<string>, options?: CommandRunOptions) =>
      commandRunner.run('sops', ['--config', '/dev/null', ...args], options)

    const readSecrets = (
      locator: SecretLocator,
    ): Effect.Effect<Readonly<Record<string, string>>, SecretStoreError> =>
      Effect.gen(function* () {
        const location = yield* resolveLocation(locator)
        const root = yield* workspaceService.root.pipe(
          Effect.mapError((cause) => SecretAccessError.make({ location, cause })),
        )
        const file = resolvePath(root, location)
        const result = yield* runSops(['decrypt', '--output-type', 'json', file], {
          throwOnExitNonZero: true,
        }).pipe(Effect.mapError((cause) => SecretAccessError.make({ location, cause })))

        // Replace the decode failure deliberately: sops output can contain
        // secrets, so no raw output or parser message may reach an error message.
        return yield* Schema.decodeEffect(
          Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
        )(result.stdout).pipe(
          Effect.mapError(() =>
            SecretParseError.make({
              location,
              reason: 'expected a flat JSON object with string values',
            }),
          ),
        )
      })

    const exists = (
      locator: SecretLocator,
    ): Effect.Effect<boolean, SecretAccessError> =>
      Effect.gen(function* () {
        const location = yield* resolveLocation(locator)
        const root = yield* workspaceService.root.pipe(
          Effect.mapError((cause) => SecretAccessError.make({ location, cause })),
        )
        const file = resolvePath(root, location)

        return yield* fileSystem
          .exists(file)
          .pipe(Effect.mapError((cause) => SecretAccessError.make({ location, cause })))
      })

    const write = (
      locator: SecretLocator,
      values: Readonly<Record<string, string>>,
    ): Effect.Effect<void, SecretStoreError> =>
      Effect.gen(function* () {
        const location = yield* resolveLocation(locator)
        const root = yield* workspaceService.root.pipe(
          Effect.mapError((cause) => SecretAccessError.make({ location, cause })),
        )
        const manifest = yield* manifestService.resolveManifest.pipe(
          Effect.mapError((cause) => SecretAccessError.make({ location, cause })),
        )
        const recipients = yield* Effect.sync(() => recipientsFor(manifest, locator))
        const file = resolvePath(root, location)
        const exists = yield* fileSystem
          .exists(file)
          .pipe(Effect.mapError((cause) => SecretAccessError.make({ location, cause })))
        const entries = Array.sortWith(Record.toEntries(values), ([key]) => key, Order.String)

        // Encrypting the merged map first keeps sops failures from touching the
        // target; the final write intentionally overwrites the file in place.
        const current: Readonly<Record<string, string>> = exists ? yield* readSecrets(locator) : {}
        const merged = Record.union(
          current,
          Record.fromEntries(entries),
          (_existing, updated) => updated,
        )
        // The inputs are plain strings and string records, so JSON.stringify cannot throw.
        // oxlint-disable-next-line effecttsgo/global-json-in-effect
        const json = JSON.stringify(
          Record.fromEntries(
            Array.sortWith(Record.toEntries(merged), ([key]) => key, Order.String),
          ),
        )

        const result = yield* runSops(
          [
            'encrypt',
            '--input-type',
            'json',
            '--output-type',
            'yaml',
            '--age',
            Array.join(recipients, ','),
            '--filename-override',
            file,
          ],
          { stdin: Stream.encodeText(Stream.make(json)), throwOnExitNonZero: true },
        ).pipe(Effect.mapError((cause) => SecretAccessError.make({ location, cause })))

        if (!exists) {
          yield* fileSystem
            .makeDirectory(path.dirname(file), { recursive: true })
            .pipe(Effect.mapError((cause) => SecretAccessError.make({ location, cause })))
        }

        yield* fileSystem
          .writeFile(file, new TextEncoder().encode(result.stdout), { mode: 0o600 })
          .pipe(Effect.mapError((cause) => SecretAccessError.make({ location, cause })))
        yield* fileSystem
          .chmod(file, 0o600)
          .pipe(Effect.mapError((cause) => SecretAccessError.make({ location, cause })))
      })

    return SecretStore.of({
      location: secretFile,
      exists,
      read: readSecrets,
      write,
    })
  }),
)

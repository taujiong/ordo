// `randomBytes` is synchronous and needs no service; the CLI only runs on Node.
// oxlint-disable-next-line effecttsgo/node-builtin-import
import { randomBytes } from 'node:crypto'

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
import type * as Stdio from 'effect/Stdio'
import * as Stream from 'effect/Stream'
import type * as Terminal from 'effect/Terminal'

import { secretDefinitions } from '#/blueprints/secret.ts'
import type { SecretContext, SecretDefinition } from '#/blueprints/secret.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import type {
  CommandExitNonZero,
  CommandRunError,
  CommandRunOptions,
} from '#/services/command-runner.ts'
import { WorkspaceService } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'
import type { SecretRequirement } from '#/utils/nix-sops-secret.ts'
import { isInteractiveShell } from '#/utils/shell.ts'

/** Workspace-relative path to the sops configuration shared by every secret file. */
const sopsConfigPath = 'config/.sops.yaml'

/** Workspace-relative directory that holds every sops secret file. */
const secretsDirectory = 'config/secrets'

const yamlExtension = '.yaml'

/** Flat key/value shape produced by every secret file and injected as environment variables. */
const SecretValues = Schema.Record(Schema.String, Schema.String)

const encodeStdin = (text: string): Stream.Stream<Uint8Array> =>
  Stream.encodeText(Stream.make(text))

// The inputs are plain strings and string records, so JSON.stringify cannot throw.
// oxlint-disable-next-line effecttsgo/global-json
const encodeJson = (value: unknown): string => JSON.stringify(value)

export class SecretParseError extends Schema.TaggedError<SecretParseError, {}>()(
  'SecretParseError',
  {
    file: Schema.String,
    config: Schema.String,
    reason: Schema.String,
  },
) {
  override get message() {
    return `Failed to parse the secrets decrypted from ${this.file} with ${this.config}:\n  ${this.reason}`
  }
}

const MissingSecretItemSchema = Schema.Struct({
  file: Schema.String,
  key: Schema.String,
  description: Schema.optional(Schema.String),
})

type MissingSecretItem = typeof MissingSecretItemSchema.Type

const missingSecretsHeader = 'Missing required sops secrets in a non-interactive session:'
const missingSecretsHint = 'Run interactively to generate them, or write them with sops.'

/** One required key that has no value and cannot be generated in this session. */
export class MissingSecretsError extends Schema.TaggedError<MissingSecretsError, {}>()(
  'MissingSecretsError',
  {
    items: Schema.NonEmptyArray(MissingSecretItemSchema),
  },
) {
  override get message() {
    return `${missingSecretsHeader}\n${describeItems(this.items)}\n${missingSecretsHint}`
  }
}

export type SecretError =
  | CommandExitNonZero
  | SecretParseError
  | CommandRunError
  | WorkspaceNotFound
  | MissingSecretsError
  | Terminal.QuitError

/** One required key and the context that makes its prompt specific. */
export interface SecretEnsureEntry {
  readonly requirement: SecretRequirement
  readonly context: SecretContext
}

export interface SecretDecryptOptions {
  readonly id: string
}

export interface SecretSetOptions {
  readonly id: string
  readonly values: Readonly<Record<string, string>>
}

export interface SecretApi {
  readonly decrypt: (
    options: SecretDecryptOptions,
  ) => Effect.Effect<Readonly<Record<string, string>>, SecretError>
  readonly set: (options: SecretSetOptions) => Effect.Effect<void, SecretError>
  readonly ensure: (entries: ReadonlyArray<SecretEnsureEntry>) => Effect.Effect<void, SecretError>
}

export class SecretService extends Context.Service<SecretService, SecretApi>()(
  '@ordo/cli/services/secret/SecretService',
) {}

const describeItems = (items: ReadonlyArray<MissingSecretItem>): string =>
  Array.join(
    Array.map(
      items,
      (item) =>
        `  ${item.file}: ${item.key}${item.description === undefined ? '' : ` (${item.description})`}`,
    ),
    '\n',
  )

const nonEmpty = <A>(items: ReadonlyArray<A>): readonly [A, ...Array<A>] => [
  Option.getOrThrow(Array.head(items)),
  ...Array.drop(1)(items),
]

// Nix-discovered host keys are arbitrary strings, so widen the literal-keyed registry.
const definitionFor = (key: string): Option.Option<SecretDefinition> =>
  Record.get(secretDefinitions as Readonly<Record<string, SecretDefinition>>, key)

const toItem = (entry: SecretEnsureEntry): MissingSecretItem => {
  const description = Option.map(
    definitionFor(entry.requirement.key),
    (definition) => definition.description,
  )
  return {
    file: entry.requirement.file,
    key: entry.requirement.key,
    ...(Option.isSome(description) ? { description: description.value } : {}),
  }
}

const missingEntries = (
  values: Readonly<Record<string, string>>,
  entries: ReadonlyArray<SecretEnsureEntry>,
): ReadonlyArray<SecretEnsureEntry> =>
  Array.filter(entries, (entry) => {
    const value = values[entry.requirement.key]
    return value === undefined || value === ''
  })

const unregisteredSecrets = (entries: ReadonlyArray<SecretEnsureEntry>): Error =>
  new Error(
    `Missing secret definitions for required sops keys:\n${describeItems(Array.map(entries, toItem))}\nAdd a definition in apps/cli/src/blueprints/secret.ts.`,
  )

const unverifiedSecrets = (entries: ReadonlyArray<SecretEnsureEntry>): Error =>
  new Error(
    `Required sops secrets are still missing after writing:\n${describeItems(Array.map(entries, toItem))}\nCheck the sops configuration and write the values again.`,
  )

/** The services a generator or the interactivity check needs from the layer. */
type SecretGenerationRequirements =
  | CommandRunner
  | FileSystem.FileSystem
  | Path.Path
  | Terminal.Terminal
  | Stdio.Stdio

export const SecretLive = Layer.effect(
  SecretService,
  Effect.gen(function* () {
    const workspaceService = yield* WorkspaceService
    const commandRunner = yield* CommandRunner
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    // Capture the services that generators and `isInteractiveShell` need once,
    // so the ensure pass can run them without widening its own requirements.
    const generationContext = yield* Effect.context<SecretGenerationRequirements>()

    // Secret ids are internal: a path under config/secrets that includes `.yaml`.
    const resolveTarget = (id: string) =>
      Effect.gen(function* () {
        const root = yield* workspaceService.root
        return {
          file: path.join(root, secretsDirectory, id),
          config: path.join(root, sopsConfigPath),
        }
      })

    // `--config` is a global sops flag and must precede the subcommand.
    const runSops = (config: string, args: ReadonlyArray<string>, options?: CommandRunOptions) =>
      commandRunner.run('sops', ['--config', config, ...args], options)

    const decrypt = ({ id }: SecretDecryptOptions) =>
      Effect.gen(function* () {
        const { file, config } = yield* resolveTarget(id)
        const result = yield* runSops(config, ['decrypt', '--output-type', 'json', file], {
          throwOnExitNonZero: true,
        })

        // Replace the decode failure deliberately: sops output can contain
        // secrets, so no raw output or parser message may reach an error message.
        return yield* Schema.decodeEffect(Schema.fromJsonString(SecretValues))(result.stdout).pipe(
          Effect.mapError(() =>
            SecretParseError.make({
              file,
              config,
              reason: 'expected a flat JSON object with string values',
            }),
          ),
        )
      })

    const set = ({ id, values }: SecretSetOptions) =>
      Effect.gen(function* () {
        const entries = Array.sortWith(Record.toEntries(values), ([key]) => key, Order.String)

        if (entries.length === 0) {
          return
        }

        const { file, config } = yield* resolveTarget(id)
        const exists = yield* fileSystem.exists(file).pipe(Effect.orDie)
        const directory = path.dirname(file)

        if (!exists) {
          yield* fileSystem.makeDirectory(directory, { recursive: true }).pipe(Effect.orDie)
        }

        // Re-encrypt the whole file so one file never has a half-applied record.
        const current: Readonly<Record<string, string>> = exists ? yield* decrypt({ id }) : {}
        const merged = Record.union(
          current,
          Record.fromEntries(entries),
          (_existing, updated) => updated,
        )
        const json = encodeJson(
          Record.fromEntries(
            Array.sortWith(Record.toEntries(merged), ([key]) => key, Order.String),
          ),
        )

        // `makeTempFile` creates a fresh mkdtemp directory around the file, which
        // would be left behind once the file is renamed out. A random name in the
        // target directory keeps the sops suffix and needs one cleanup path.
        const temp = path.join(
          directory,
          `.ordo-secret-${randomBytes(12).toString('hex')}${yamlExtension}`,
        )

        const write = Effect.gen(function* () {
          const result = yield* runSops(
            config,
            [
              'encrypt',
              '--input-type',
              'json',
              '--output-type',
              'yaml',
              '--filename-override',
              file,
            ],
            { stdin: encodeStdin(json), throwOnExitNonZero: true },
          )

          yield* fileSystem
            .writeFile(temp, new TextEncoder().encode(result.stdout), { mode: 0o600 })
            .pipe(Effect.orDie)
          yield* fileSystem.chmod(temp, 0o600).pipe(Effect.orDie)
          yield* fileSystem.rename(temp, file).pipe(Effect.orDie)
        })

        // Clean up on success (after the rename), failure, and interruption.
        yield* write.pipe(
          Effect.ensuring(fileSystem.remove(temp, { force: true }).pipe(Effect.orDie)),
        )
      })

    const ensure = (entries: ReadonlyArray<SecretEnsureEntry>): Effect.Effect<void, SecretError> =>
      Effect.gen(function* () {
        const root = yield* workspaceService.root

        const unique = Array.dedupeWith(
          entries,
          (left, right) =>
            left.requirement.file === right.requirement.file &&
            left.requirement.key === right.requirement.key,
        )
        const grouped = Array.groupBy(unique, (entry) => entry.requirement.file)
        const groups = Array.sortWith(Record.toEntries(grouped), ([file]) => file, Order.String)

        const missing: Array<SecretEnsureEntry> = []

        for (const [file, group] of groups) {
          const absolute = path.join(root, secretsDirectory, file)
          const exists = yield* fileSystem.exists(absolute).pipe(Effect.orDie)

          if (!exists) {
            missing.push(...group)
            continue
          }

          const values = yield* decrypt({ id: file })
          missing.push(...missingEntries(values, group))
        }

        if (missing.length === 0) {
          return
        }

        const unregistered = Array.filter(missing, (entry) =>
          Option.isNone(definitionFor(entry.requirement.key)),
        )

        if (unregistered.length > 0) {
          return yield* Effect.die(unregisteredSecrets(unregistered))
        }

        const interactive = yield* isInteractiveShell.pipe(Effect.provide(generationContext))

        if (!interactive) {
          return yield* MissingSecretsError.make({
            items: nonEmpty(Array.map(missing, toItem)),
          })
        }

        // Collect every generated value before writing, so quitting a prompt leaves
        // each secret file exactly as it was.
        const valuesByFile = new Map<string, Record<string, string>>()

        for (const entry of missing) {
          const definition = Option.getOrThrow(definitionFor(entry.requirement.key))
          const value = yield* definition
            .generator(entry.requirement.key, entry.context)
            .pipe(Effect.provide(generationContext))
          const values = valuesByFile.get(entry.requirement.file) ?? {}
          values[entry.requirement.key] = value
          valuesByFile.set(entry.requirement.file, values)
        }

        for (const [file] of groups) {
          const values = valuesByFile.get(file)

          if (values !== undefined) {
            yield* set({ id: file, values })
          }
        }

        const remaining: Array<SecretEnsureEntry> = []

        // Files that were already complete need no verification: the detection
        // pass already proved their values non-empty.
        for (const [file, group] of groups) {
          if (!valuesByFile.has(file)) {
            continue
          }

          const values = yield* decrypt({ id: file })
          remaining.push(...missingEntries(values, group))
        }

        if (remaining.length > 0) {
          return yield* Effect.die(unverifiedSecrets(remaining))
        }
      })

    return SecretService.of({ decrypt, set, ensure })
  }),
)

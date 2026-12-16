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
import { Document } from 'yaml'

import { defaultSecretGenerator, secretDefinitions } from '#/blueprints/secret.ts'
import type { SecretDefinition, SecretLocator } from '#/blueprints/secret.ts'
import type { ManifestData } from '#/models/manifest.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunOptions } from '#/services/command-runner.ts'
import { ManifestService } from '#/services/manifest.ts'
import { WorkspaceService } from '#/services/workspace.ts'
import { HostNameSchema, UserNameSchema } from '#/utils/common-schemas.ts'
import { isInteractiveShell } from '#/utils/shell.ts'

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

/** One required key that has no value and cannot be generated in this session. */
export class MissingSecretsError extends Schema.TaggedError<MissingSecretsError, {}>()(
  'MissingSecretsError',
  {
    items: Schema.NonEmptyArray(MissingSecretItemSchema),
  },
) {
  override get message() {
    return `Missing required sops secrets in a non-interactive session:\n${describeItems(this.items)}\nRun interactively to generate them, or write them with sops.`
  }
}

/** A dependency failed while accessing one sops secret file; `cause` carries the failure. */
export class SecretAccessError extends Schema.TaggedError<SecretAccessError, {}>()(
  'SecretAccessError',
  {
    file: Schema.String,
    cause: Schema.ErrorInstance(),
  },
) {
  override get message() {
    return `Failed to access the sops secrets in ${this.file}:\n  ${this.cause.message}`
  }
}

/** The sops configuration could not be generated. */
export class SecretConfigError extends Schema.TaggedError<SecretConfigError, {}>()(
  'SecretConfigError',
  {
    cause: Schema.ErrorInstance(),
  },
) {
  override get message() {
    return `The sops configuration could not be generated:\n  ${this.cause.message}`
  }
}

export type SecretError =
  | SecretParseError
  | MissingSecretsError
  | SecretAccessError
  | SecretConfigError

/** One required key and the locator whose file must hold it. */
export interface SecretRequirement {
  readonly locator: SecretLocator
  readonly key: string
}

export interface SecretApi {
  readonly decrypt: (
    locator: SecretLocator,
  ) => Effect.Effect<Readonly<Record<string, string>>, SecretError>
  readonly ensure: (
    requirements: ReadonlyArray<SecretRequirement>,
  ) => Effect.Effect<void, SecretError>
  /** Writes `config/.sops.yaml` from `config/manifest.yaml` and returns its path. */
  readonly generateConfig: Effect.Effect<string, SecretConfigError>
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

// Nix-discovered host keys are arbitrary strings, so widen the literal-keyed registry.
const definitionFor = (key: string): Option.Option<SecretDefinition> =>
  Record.get(secretDefinitions as Readonly<Record<string, SecretDefinition>>, key)

/** The workspace-relative sops file for a locator, under `config/secrets`. */
const secretFile = (locator: SecretLocator): string => {
  switch (locator.kind) {
    case 'host':
      if (Option.isNone(Schema.decodeOption(HostNameSchema)(locator.name))) {
        throw new Error(`Invalid host name in a secret locator: '${locator.name}'`)
      }
      return `hosts/${locator.name}.yaml`
    case 'user':
      if (Option.isNone(Schema.decodeOption(UserNameSchema)(locator.name))) {
        throw new Error(`Invalid user name in a secret locator: '${locator.name}'`)
      }
      return `users/${locator.name}.yaml`
    case 'tofu':
      return `tofu/${locator.stage}.yaml`
  }
}

const toItem = (requirement: SecretRequirement): MissingSecretItem => {
  const description = Option.map(
    definitionFor(requirement.key),
    (definition) => definition.description,
  )
  return {
    file: secretFile(requirement.locator),
    key: requirement.key,
    ...(Option.isSome(description) ? { description: description.value } : {}),
  }
}

const missingRequirements = (
  values: Readonly<Record<string, string>>,
  requirements: ReadonlyArray<SecretRequirement>,
): ReadonlyArray<SecretRequirement> =>
  Array.filter(requirements, (requirement) => {
    const value = values[requirement.key]
    return value === undefined || value === ''
  })

const unregisteredSecrets = (requirements: ReadonlyArray<SecretRequirement>): Error =>
  new Error(
    `Missing secret definitions for required sops keys:\n${describeItems(Array.map(requirements, toItem))}\nAdd a definition in apps/cli/src/blueprints/secret.ts.`,
  )

const unverifiedSecrets = (requirements: ReadonlyArray<SecretRequirement>): Error =>
  new Error(
    `Required sops secrets are still missing after writing:\n${describeItems(Array.map(requirements, toItem))}\nCheck the sops configuration and write the values again.`,
  )

/** Build the generated `.sops.yaml` configuration from the decoded manifest. */
const renderSopsConfig = (data: ManifestData): string => {
  const users = Array.sortWith(Record.toEntries(data.users), ([name]) => name, Order.String)
  const hosts = Array.sortWith(Record.toEntries(data.hosts), ([name]) => name, Order.String)
  const admins = Array.sort(Array.dedupe(data.home.admins), Order.String)
  const document = new Document()
  const userAnchors = Array.map(users, ([userName, user]) => {
    const node = document.createNode(user.ageRecipient)
    node.anchor = `user_${userName}`
    return [userName, node] as const
  })
  const anchors = Record.fromEntries(userAnchors)
  const aliasFor = (userName: string) =>
    document.createAlias(Option.getOrThrow(Record.get(anchors, userName)))
  const creationRule = (pathRegex: string, recipients: ReadonlyArray<string>) => ({
    path_regex: pathRegex,
    key_groups: [{ age: Array.map(recipients, aliasFor) }],
  })

  document.set(
    'keys',
    Array.map(userAnchors, ([, node]) => node),
  )
  document.set('creation_rules', [
    ...Array.map(hosts, ([hostName, host]) =>
      creationRule(`^secrets/hosts/${hostName}.yaml$`, [host.user.person]),
    ),
    creationRule('^secrets/tofu/.*\\.yaml$', admins),
    ...Array.map(users, ([userName]) =>
      creationRule(`^secrets/users/${userName}.yaml$`, [userName]),
    ),
  ])

  return document.toString({ lineWidth: 0 })
}

export const SecretLive = Layer.effect(
  SecretService,
  Effect.gen(function* () {
    const workspaceService = yield* WorkspaceService
    const commandRunner = yield* CommandRunner
    const manifestService = yield* ManifestService
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    // Capture the services that generators and `isInteractiveShell` need once,
    // so the ensure pass can run them without widening its own requirements.
    const generationContext = yield* Effect.context<
      CommandRunner | FileSystem.FileSystem | Path.Path | Terminal.Terminal | Stdio.Stdio
    >()

    const resolveTarget = (root: string, locator: SecretLocator) => ({
      file: path.join(root, 'config/secrets', secretFile(locator)),
      config: path.join(root, 'config/.sops.yaml'),
    })

    // `--config` is a global sops flag and must precede the subcommand.
    const runSops = (config: string, args: ReadonlyArray<string>, options?: CommandRunOptions) =>
      commandRunner.run('sops', ['--config', config, ...args], options)

    const readSecrets = (locator: SecretLocator) =>
      Effect.gen(function* () {
        const root = yield* workspaceService.root
        const { file, config } = resolveTarget(root, locator)
        const result = yield* runSops(config, ['decrypt', '--output-type', 'json', file], {
          throwOnExitNonZero: true,
        })

        // Replace the decode failure deliberately: sops output can contain
        // secrets, so no raw output or parser message may reach an error message.
        return yield* Schema.decodeEffect(
          Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
        )(result.stdout).pipe(
          Effect.mapError(() =>
            SecretParseError.make({
              file,
              config,
              reason: 'expected a flat JSON object with string values',
            }),
          ),
        )
      })

    // Keep the service contract independent of the dependency errors that produced it.
    const decrypt = (
      locator: SecretLocator,
    ): Effect.Effect<Readonly<Record<string, string>>, SecretParseError | SecretAccessError> =>
      readSecrets(locator).pipe(
        Effect.mapError((cause) =>
          Schema.is(SecretParseError)(cause)
            ? cause
            : SecretAccessError.make({ file: secretFile(locator), cause }),
        ),
      )

    const writeSecrets = (locator: SecretLocator, values: Readonly<Record<string, string>>) =>
      Effect.gen(function* () {
        const entries = Array.sortWith(Record.toEntries(values), ([key]) => key, Order.String)
        const root = yield* workspaceService.root
        const { file, config } = resolveTarget(root, locator)
        const exists = yield* fileSystem.exists(file).pipe(Effect.orDie)
        const directory = path.dirname(file)

        if (!exists) {
          yield* fileSystem.makeDirectory(directory, { recursive: true }).pipe(Effect.orDie)
        }

        // Re-encrypt the whole file so one file never has a half-applied record.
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

        // `makeTempFile` creates a fresh mkdtemp directory around the file, which
        // would be left behind once the file is renamed out. A random name in the
        // target directory keeps the sops suffix and needs one cleanup path.
        const temp = path.join(directory, `.ordo-secret-${randomBytes(12).toString('hex')}.yaml`)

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
            { stdin: Stream.encodeText(Stream.make(json)), throwOnExitNonZero: true },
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

    const generateConfig = Effect.gen(function* () {
      const manifest = yield* manifestService.resolveManifest
      const configRoot = yield* workspaceService.configRoot
      const file = path.join(configRoot, '.sops.yaml')

      yield* fileSystem.writeFileString(file, renderSopsConfig(manifest.source))

      return file
    }).pipe(
      // Keep the service contract independent of the dependency errors that produced it.
      Effect.mapError((cause) => SecretConfigError.make({ cause })),
    )

    const set = (
      locator: SecretLocator,
      values: Readonly<Record<string, string>>,
    ): Effect.Effect<void, SecretParseError | SecretAccessError> =>
      writeSecrets(locator, values).pipe(
        Effect.mapError((cause) =>
          Schema.is(SecretParseError)(cause)
            ? cause
            : SecretAccessError.make({ file: secretFile(locator), cause }),
        ),
      )

    const ensure = (
      requirements: ReadonlyArray<SecretRequirement>,
    ): Effect.Effect<void, SecretError> =>
      Effect.gen(function* () {
        // A failed workspace resolution affects every secret file, so name the directory.
        const root = yield* workspaceService.root.pipe(
          Effect.mapError((cause) => SecretAccessError.make({ file: 'config/secrets', cause })),
        )

        const unique = Array.dedupeWith(
          requirements,
          (left, right) =>
            secretFile(left.locator) === secretFile(right.locator) && left.key === right.key,
        )
        const grouped = Array.groupBy(unique, (requirement) => secretFile(requirement.locator))
        const groups = Array.sortWith(Record.toEntries(grouped), ([file]) => file, Order.String)

        const missing: Array<SecretRequirement> = []

        for (const [, group] of groups) {
          const locator = Option.getOrThrow(Array.head(group)).locator
          const { file } = resolveTarget(root, locator)
          const exists = yield* fileSystem.exists(file).pipe(Effect.orDie)

          if (!exists) {
            missing.push(...group)
            continue
          }

          const values = yield* decrypt(locator)
          missing.push(...missingRequirements(values, group))
        }

        if (missing.length === 0) {
          return
        }

        const unregistered = Array.filter(missing, (requirement) =>
          Option.isNone(definitionFor(requirement.key)),
        )

        if (unregistered.length > 0) {
          return yield* Effect.die(unregisteredSecrets(unregistered))
        }

        const interactive = yield* isInteractiveShell.pipe(Effect.provide(generationContext))

        if (!interactive) {
          const items = Array.map(missing, toItem)
          return yield* MissingSecretsError.make({
            items: [Option.getOrThrow(Array.head(items)), ...Array.drop(1)(items)],
          })
        }

        // Collect every generated value before writing, so quitting a prompt leaves
        // each secret file exactly as it was.
        const valuesByFile = new Map<
          string,
          { readonly locator: SecretLocator; readonly values: Record<string, string> }
        >()

        for (const requirement of missing) {
          const definition = Option.getOrThrow(definitionFor(requirement.key))
          const generator = definition.generator ?? defaultSecretGenerator
          const value = yield* generator(definition, requirement.locator).pipe(
            Effect.provide(generationContext),
            Effect.mapError((cause) =>
              SecretAccessError.make({ file: secretFile(requirement.locator), cause }),
            ),
          )
          const file = secretFile(requirement.locator)
          const values: Record<string, string> = valuesByFile.get(file)?.values ?? {}
          values[requirement.key] = value
          valuesByFile.set(file, { locator: requirement.locator, values })
        }

        for (const { locator, values } of valuesByFile.values()) {
          yield* set(locator, values)
        }

        const remaining: Array<SecretRequirement> = []

        // Files that were already complete need no verification: the detection
        // pass already proved their values non-empty.
        for (const [file, group] of groups) {
          if (!valuesByFile.has(file)) {
            continue
          }

          const locator = Option.getOrThrow(Array.head(group)).locator
          const values = yield* decrypt(locator)
          remaining.push(...missingRequirements(values, group))
        }

        if (remaining.length > 0) {
          return yield* Effect.die(unverifiedSecrets(remaining))
        }
      })

    return SecretService.of({ decrypt, ensure, generateConfig })
  }),
)

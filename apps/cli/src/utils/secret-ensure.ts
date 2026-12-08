import * as Array from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Order from 'effect/Order'
import * as Path from 'effect/Path'
import * as Record from 'effect/Record'
import * as Schema from 'effect/Schema'
import type * as Stdio from 'effect/Stdio'
import type * as Terminal from 'effect/Terminal'

import { secretDefinitions } from '#/blueprints/secret.ts'
import type { SecretContext, SecretDefinition } from '#/blueprints/secret.ts'
import type { Host } from '#/models/host.ts'
import type { User } from '#/models/user.ts'
import type { CommandRunner } from '#/services/command-runner.ts'
import type { CommandExitNonZero } from '#/services/command-runner.ts'
import { Secret, resolveSecretFilePath } from '#/services/secret.ts'
import type { SecretError } from '#/services/secret.ts'
import { Workspace } from '#/services/workspace.ts'
import { hostSecretRequirements, userSecretRequirements } from '#/utils/nix-sops-secret.ts'
import type { SecretRequirement, SecretRequirementPathError } from '#/utils/nix-sops-secret.ts'
import { isInteractiveShell } from '#/utils/shell.ts'

export interface SecretEnsureEntry {
  readonly requirement: SecretRequirement
  readonly context: SecretContext
}

const MissingSecretItemSchema = Schema.Struct({
  file: Schema.String,
  key: Schema.String,
  description: Schema.optional(Schema.String),
})

export type MissingSecretItem = typeof MissingSecretItemSchema.Type

export type MissingSecretsReason = 'unregistered' | 'non-interactive' | 'verification'

export class MissingSecretsError extends Schema.TaggedError<MissingSecretsError, {}>()(
  'MissingSecretsError',
  {
    reason: Schema.Literals(['unregistered', 'non-interactive', 'verification']),
    items: Schema.NonEmptyArray(MissingSecretItemSchema),
  },
) {
  override get message() {
    const header = (() => {
      switch (this.reason) {
        case 'unregistered':
          return 'Missing secret definitions for required sops keys:'
        case 'non-interactive':
          return 'Missing required sops secrets in a non-interactive session:'
        case 'verification':
          return 'Required sops secrets are still missing after writing:'
      }
    })()

    const lines = Array.join(
      Array.map(
        this.items,
        (item) =>
          `  ${item.file}: ${item.key}${item.description === undefined ? '' : ` (${item.description})`}`,
      ),
      '\n',
    )

    const hint = (() => {
      switch (this.reason) {
        case 'unregistered':
          return 'Add a definition in apps/cli/src/blueprints/secret.ts.'
        case 'non-interactive':
          return 'Run interactively to generate them, or write them with sops.'
        case 'verification':
          return 'Check the sops configuration and write the values again.'
      }
    })()

    return `${header}\n${lines}\n${hint}`
  }
}

export type SecretEnsureError =
  | SecretError
  | CommandExitNonZero
  | SecretRequirementPathError
  | MissingSecretsError
  | Terminal.QuitError

const nonEmpty = <A>(items: ReadonlyArray<A>): readonly [A, ...Array<A>] => [
  Option.getOrThrow(Array.head(items)),
  ...Array.drop(1)(items),
]

const definitionFor = (key: string): Option.Option<SecretDefinition> =>
  Record.get(secretDefinitions, key)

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

const missingError = (
  reason: MissingSecretsReason,
  entries: ReadonlyArray<SecretEnsureEntry>,
): MissingSecretsError =>
  MissingSecretsError.make({ reason, items: nonEmpty(Array.map(entries, toItem)) })

/**
 * Ensures every required sops key has a non-empty value, generating and
 * writing the missing ones in one pass when the session is interactive.
 */
export const ensureSecrets = (
  entries: ReadonlyArray<SecretEnsureEntry>,
): Effect.Effect<
  void,
  SecretEnsureError,
  | Secret
  | Workspace
  | CommandRunner
  | FileSystem.FileSystem
  | Path.Path
  | Terminal.Terminal
  | Stdio.Stdio
> =>
  Effect.gen(function* () {
    const secret = yield* Secret
    const workspace = yield* Workspace
    const path = yield* Path.Path
    const fs = yield* FileSystem.FileSystem
    const root = yield* workspace.root

    const unique = Array.dedupeWith(
      entries,
      (left, right) =>
        left.requirement.file === right.requirement.file &&
        left.requirement.key === right.requirement.key,
    )
    const grouped = Array.groupBy(unique, (entry) => entry.requirement.file)
    const files = Array.sort(Record.keys(grouped), Order.String)

    const missing: Array<SecretEnsureEntry> = []

    for (const file of files) {
      const group = Option.getOrThrow(Record.get(grouped, file))
      const absolute = yield* resolveSecretFilePath(file, root, path)
      const exists = yield* fs.exists(absolute).pipe(Effect.orDie)

      if (!exists) {
        missing.push(...Array.fromIterable(group))
        continue
      }

      const values = yield* secret.decrypt({ id: file })

      for (const entry of group) {
        const value = values[entry.requirement.key]
        if (value === undefined || value === '') {
          missing.push(entry)
        }
      }
    }

    if (missing.length === 0) {
      return
    }

    const unregistered = Array.filter(missing, (entry) =>
      Option.isNone(definitionFor(entry.requirement.key)),
    )

    if (unregistered.length > 0) {
      return yield* missingError('unregistered', unregistered)
    }

    const interactive = yield* isInteractiveShell

    if (!interactive) {
      return yield* missingError('non-interactive', missing)
    }

    // Collect every generated value before writing, so quitting a prompt leaves
    // each secret file exactly as it was.
    const valuesByFile = new Map<string, Record<string, string>>()

    for (const entry of missing) {
      const definition = Option.getOrThrow(definitionFor(entry.requirement.key))
      const value = yield* definition.generator(entry.context)
      const values = valuesByFile.get(entry.requirement.file) ?? {}
      values[entry.requirement.key] = value
      valuesByFile.set(entry.requirement.file, values)
    }

    for (const file of files) {
      const values = valuesByFile.get(file)

      if (values !== undefined) {
        yield* secret.set({ id: file, values })
      }
    }

    const remaining: Array<SecretEnsureEntry> = []

    // Files that were already complete need no verification: the detection
    // pass already proved their values non-empty.
    for (const file of files) {
      if (!valuesByFile.has(file)) {
        continue
      }

      const group = Option.getOrThrow(Record.get(grouped, file))
      const values = yield* secret.decrypt({ id: file })

      for (const entry of group) {
        const value = values[entry.requirement.key]
        if (value === undefined || value === '') {
          remaining.push(entry)
        }
      }
    }

    if (remaining.length > 0) {
      return yield* missingError('verification', remaining)
    }
  })

/** Resolves and ensures the sops secrets required by a host and its home user. */
// Called positionally by `host deploy`; a pipeable form adds no value.
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature
export const ensureHostSecrets = (
  host: Host,
  user: User,
): Effect.Effect<
  void,
  SecretEnsureError,
  | Secret
  | Workspace
  | CommandRunner
  | FileSystem.FileSystem
  | Path.Path
  | Terminal.Terminal
  | Stdio.Stdio
> =>
  Effect.gen(function* () {
    const hostRequirements = yield* hostSecretRequirements(host)
    const userRequirements = yield* userSecretRequirements(host)

    const entries: ReadonlyArray<SecretEnsureEntry> = [
      ...Array.map(hostRequirements, (requirement) => ({
        requirement,
        context: { kind: 'host' as const, host },
      })),
      ...Array.map(userRequirements, (requirement) => ({
        requirement,
        context: { kind: 'user' as const, user },
      })),
    ]

    yield* ensureSecrets(entries)
  })

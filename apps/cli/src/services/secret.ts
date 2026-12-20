import * as Array from 'effect/Array'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Order from 'effect/Order'
import * as Record from 'effect/Record'
import * as Schema from 'effect/Schema'

import {
  defaultSecretGenerator,
  secretDefinitions,
  secretLocatorKey,
} from '#/blueprints/secret.ts'
import type {
  AnySecretGenerationError,
  AnySecretGenerationServices,
  SecretBinding,
  SecretDefinition,
  SecretLocator,
} from '#/blueprints/secret.ts'
import type { CommandRunner } from '#/services/command-runner.ts'
import { PromptService } from '#/services/prompt.ts'
import { SecretAccessError, SecretStore } from '#/services/secret-store.ts'
import type { SecretParseError } from '#/services/secret-store.ts'

export { SecretAccessError, SecretParseError } from '#/services/secret-store.ts'

const MissingSecretItemSchema = Schema.Struct({
  location: Schema.String,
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
    return `Missing required secrets in a non-interactive session:\n${describeItems(this.items)}\nRun interactively to generate them, or write them to the listed locations.`
  }
}

export type SecretError = SecretParseError | MissingSecretsError | SecretAccessError

export interface SecretApi {
  readonly read: (
    locator: SecretLocator,
  ) => Effect.Effect<Readonly<Record<string, string>>, SecretError>
  readonly ensure: (
    bindings: ReadonlyArray<SecretBinding<string>>,
  ) => Effect.Effect<void, SecretError>
}

export class SecretService extends Context.Service<SecretService, SecretApi>()(
  '@ordo/cli/services/secret/SecretService',
) {}

const describeItems = (items: ReadonlyArray<MissingSecretItem>): string =>
  Array.join(
    Array.map(
      items,
      (item) =>
        `  ${item.location}: ${item.key}${item.description === undefined ? '' : ` (${item.description})`}`,
    ),
    '\n',
  )

type AnySecretDefinition = SecretDefinition<
  AnySecretGenerationError,
  AnySecretGenerationServices
>

// Nix-discovered host keys are arbitrary strings, so widen the literal-keyed registry.
const definitionFor = (secret: string): Option.Option<AnySecretDefinition> =>
  Record.get(secretDefinitions as Readonly<Record<string, AnySecretDefinition>>, secret)

const toItem = (
  binding: SecretBinding<string>,
  location: (locator: SecretLocator) => string,
): MissingSecretItem => {
  const description = Option.map(
    definitionFor(binding.secret),
    (definition) => definition.description,
  )
  return {
    location: location(binding.locator),
    key: binding.key,
    ...(Option.isSome(description) ? { description: description.value } : {}),
  }
}

const missingBindings = (
  values: Readonly<Record<string, string>>,
  bindings: ReadonlyArray<SecretBinding<string>>,
): ReadonlyArray<SecretBinding<string>> =>
  Array.filter(bindings, (binding) => {
    const value = values[binding.key]
    return value === undefined || value === ''
  })

const unregisteredSecrets = (
  bindings: ReadonlyArray<SecretBinding<string>>,
  location: (locator: SecretLocator) => string,
): Error =>
  new Error(
    `Missing secret definitions for required keys:\n${describeItems(Array.map(bindings, (binding) => toItem(binding, location)))}\nAdd a definition in apps/cli/src/blueprints/secret.ts.`,
  )

const unverifiedSecrets = (
  bindings: ReadonlyArray<SecretBinding<string>>,
  location: (locator: SecretLocator) => string,
): Error =>
  new Error(
    `Required secrets are still missing after writing:\n${describeItems(Array.map(bindings, (binding) => toItem(binding, location)))}\nCheck the secret store and write the values again.`,
  )

export const SecretLive = Layer.effect(
  SecretService,
  Effect.gen(function* () {
    const secretStore = yield* SecretStore
    const promptService = yield* PromptService

    // Capture the services that definitions need once, so the ensure pass can run
    // every generator without widening its own requirements.
    const generationContext = yield* Effect.context<PromptService | CommandRunner>()

    const read = (locator: SecretLocator) => secretStore.read(locator)

    const ensure = (
      bindings: ReadonlyArray<SecretBinding<string>>,
    ): Effect.Effect<void, SecretError> =>
      Effect.gen(function* () {
        const unique = Array.dedupeWith(
          bindings,
          (left, right) =>
            secretLocatorKey(left.locator) === secretLocatorKey(right.locator) &&
            left.key === right.key,
        )
        const grouped = Array.groupBy(unique, (binding) => secretLocatorKey(binding.locator))
        const groups = Array.sortWith(
          Record.toEntries(grouped),
          ([, group]) => secretStore.location(Option.getOrThrow(Array.head(group)).locator),
          Order.String,
        )

        const missing: Array<SecretBinding<string>> = []

        for (const [, group] of groups) {
          const locator = Option.getOrThrow(Array.head(group)).locator
          const exists = yield* secretStore.exists(locator)

          if (!exists) {
            missing.push(...group)
            continue
          }

          const values = yield* secretStore.read(locator)
          missing.push(...missingBindings(values, group))
        }

        if (missing.length === 0) {
          return
        }

        const unregistered = Array.filter(missing, (binding) =>
          Option.isNone(definitionFor(binding.secret)),
        )

        if (unregistered.length > 0) {
          return yield* Effect.die(unregisteredSecrets(unregistered, secretStore.location))
        }

        const interactive = yield* promptService.isInteractive

        if (!interactive) {
          const items = Array.map(missing, (binding) => toItem(binding, secretStore.location))
          return yield* MissingSecretsError.make({
            items: [Option.getOrThrow(Array.head(items)), ...Array.drop(1)(items)],
          })
        }

        // Collect every generated value before writing, so quitting a prompt leaves
        // each secret file exactly as it was.
        const valuesByLocator = new Map<
          string,
          { readonly locator: SecretLocator; readonly values: Record<string, string> }
        >()

        for (const binding of missing) {
          const definition = Option.getOrThrow(definitionFor(binding.secret))
          const generator = definition.generator ?? defaultSecretGenerator
          const value = yield* generator(definition, binding.locator).pipe(
            Effect.provide(generationContext),
            Effect.mapError((cause) =>
              SecretAccessError.make({
                location: secretStore.location(binding.locator),
                cause,
              }),
            ),
          )
          const key = secretLocatorKey(binding.locator)
          const entry = valuesByLocator.get(key) ?? {
            locator: binding.locator,
            values: {},
          }
          entry.values[binding.key] = value
          valuesByLocator.set(key, entry)
        }

        for (const { locator, values } of valuesByLocator.values()) {
          yield* secretStore.write(locator, values)
        }

        const remaining: Array<SecretBinding<string>> = []

        // Locators that were already complete need no verification: the detection
        // pass already proved their values non-empty.
        for (const [, group] of groups) {
          const locator = Option.getOrThrow(Array.head(group)).locator
          if (!valuesByLocator.has(secretLocatorKey(locator))) {
            continue
          }

          const values = yield* secretStore.read(locator)
          remaining.push(...missingBindings(values, group))
        }

        if (remaining.length > 0) {
          return yield* Effect.die(unverifiedSecrets(remaining, secretStore.location))
        }
      })

    return SecretService.of({ read, ensure })
  }),
)

// `randomBytes` is synchronous and needs no service; the CLI only runs on Node.
// oxlint-disable-next-line effecttsgo/node-builtin-import
import { randomBytes } from 'node:crypto'

import * as Effect from 'effect/Effect'
import * as CommandLine from 'effect/process/CommandLine'
import * as Schema from 'effect/Schema'
import * as Stream from 'effect/Stream'
import * as String from 'effect/String'

import type { TofuStage } from '#/blueprints/tofu.ts'
import { CommandRunError, CommandRunner } from '#/services/command-runner.ts'
import type { CommandExitNonZero } from '#/services/command-runner.ts'
import { PromptService as PromptServiceTag } from '#/services/prompt.ts'
import type { PromptError, PromptService } from '#/services/prompt.ts'

/** The host, user, or stage a secret belongs to; it also makes prompts specific. */
export type SecretLocator =
  | { readonly kind: 'host'; readonly key: string }
  | { readonly kind: 'user'; readonly key: string }
  | { readonly kind: 'tofu'; readonly key: TofuStage }

/** Stable key for deduplicating, grouping, and sorting secret locators. */
export const secretLocatorKey = (locator: SecretLocator): string =>
  `${locator.kind}\u0000${locator.key}`

/** Effectful input validator returning the value or a user-facing failure message. */
export type Validator = (value: string) => Effect.Effect<string, string>

/** Builds a validator from a schema and the message shown when it does not match. */
// Called as a factory, not a curried pipeline.
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature
export const validateWith =
  (schema: Schema.Schema<string>, message: string): Validator =>
  (value) =>
    Schema.is(schema)(value) ? Effect.succeed(value) : Effect.fail(message)

/** Formats a locator as the prompt target: `host x`, `user x`, or `the x stage`. */
export const formatSecretTarget = (locator: SecretLocator): string => {
  switch (locator.kind) {
    case 'host':
      return `host ${locator.key}`
    case 'user':
      return `user ${locator.key}`
    case 'tofu':
      return `the ${locator.key} stage`
  }
}

/**
 * Prompts for a secret value with default non-empty validation. `redact` follows
 * `secret.redact`; `confirm` asks twice and fails when both entries differ.
 */
// Called positionally with a required secret and locator.
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature
export const promptSecret = (
  secret: SecretMetadata,
  locator: SecretLocator,
  options: {
    readonly description?: string
    readonly validate?: Validator
    readonly confirm?: boolean
  } = {},
): SecretGeneration<PromptError, PromptService> =>
  Effect.flatMap(PromptServiceTag, (prompt) =>
    prompt.text({
      message: `${options.description ?? secret.description} for ${formatSecretTarget(locator)}`,
      validate: options.validate ?? validateWith(Schema.NonEmptyString, 'A value is required'),
      redact: secret.redact,
      ...(options.confirm === true ? { confirm: true } : {}),
    }),
  )

export interface SecretMetadata {
  readonly description: string
  /** Whether the prompt hides the typed value. */
  readonly redact: boolean
}

/** Produces one secret value without exposing it in argv, logs, or errors. */
export type SecretGeneration<
  E = PromptError,
  R = PromptService,
> = Effect.Effect<string, E, R>

/** Produces one value from a definition and its locator. */
export type SecretGenerator<
  E = PromptError,
  R = PromptService,
> = (secret: SecretMetadata, locator: SecretLocator) => SecretGeneration<E, R>

export interface SecretDefinition<
  E = PromptError,
  R = PromptService,
> extends SecretMetadata {
  readonly generator?: SecretGenerator<E, R>
}

export type AnySecretGenerationError = PromptError | CommandExitNonZero | CommandRunError
export type AnySecretGenerationServices = PromptService | CommandRunner

/** Prompts for a Vaultwarden admin password and returns its Argon2id PHC hash. */
// The generator is a value, not a curried pipeline.
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature
export const vaultwardenAdminTokenGenerator: SecretGenerator<
  PromptError | CommandExitNonZero | CommandRunError,
  PromptService | CommandRunner
> = (secret, locator) =>
  Effect.gen(function* () {
    const password = yield* promptSecret(secret, locator, {
      description: 'Vaultwarden admin password',
      validate: validateWith(
        Schema.String.check(Schema.isMinLength(8)),
        'Use a password of at least 8 characters',
      ),
      confirm: true,
    })
    const salt = randomBytes(32).toString('base64')
    const argon2Args = [salt, '-e', '-id', '-k', '65540', '-t', '3', '-p', '4', '-l', '32']
    const args = ['shell', 'nixpkgs#libargon2', '-c', 'argon2', ...argon2Args]
    const command = CommandLine.display(['nix', ...args])
    const commandRunner = yield* CommandRunner
    const result = yield* commandRunner.run('nix', args, {
      stdin: Stream.encodeText(Stream.make(password)),
      throwOnExitNonZero: true,
    })

    const hash = String.trimEnd(result.stdout)

    const vaultwardenPhcPattern =
      /^\$argon2id\$v=19\$m=65540,t=3,p=4\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/
    if (!vaultwardenPhcPattern.test(hash)) {
      return yield* CommandRunError.make({
        command,
        cause: new Error('argon2 did not produce a Vaultwarden-compatible Argon2id PHC string'),
      })
    }

    return hash
  })

/**
 * How each supported secret key is produced. A new key needs an entry here
 * before `ordo host deploy` or `ordo tofu` can generate it.
 */
export const secretDefinitions = {
  restic_password: {
    description: 'Restic repository password',
    redact: true,
    generator: (secret: SecretMetadata, locator: SecretLocator) =>
      promptSecret(secret, locator, { confirm: true }),
  },
  vaultwarden_admin_token: {
    description: 'Vaultwarden admin token (Argon2id PHC hash)',
    redact: true,
    generator: vaultwardenAdminTokenGenerator,
  },
  smtp_password: { description: 'SMTP password', redact: true },
  tailscale_auth_key: { description: 'Tailscale auth key', redact: true },
  cloudflare_api_token: { description: 'Cloudflare API token', redact: true },
  github_authentication_only_token: {
    description: 'GitHub authentication-only token',
    redact: true,
  },
  aws_access_key_id: { description: 'AWS access key ID', redact: false },
  aws_endpoint_url_s3: { description: 'S3 endpoint URL', redact: false },
  aws_secret_access_key: { description: 'AWS secret access key', redact: true },
  cloudflare_account_id: { description: 'Cloudflare account ID', redact: false },
  spaceship_api_key: { description: 'Spaceship API key', redact: true },
  spaceship_api_secret: { description: 'Spaceship API secret', redact: true },
  tailscale_oauth_client_id: { description: 'Tailscale OAuth client ID', redact: false },
  tailscale_oauth_client_secret: { description: 'Tailscale OAuth client secret', redact: true },
} as const satisfies Readonly<
  Record<string, SecretDefinition<AnySecretGenerationError, AnySecretGenerationServices>>
>

/** Every canonical secret key with a definition in `secretDefinitions`. */
export type SecretId = keyof typeof secretDefinitions

/** One required secret and the final key used by its consumer. */
export interface SecretBinding<Secret extends string = SecretId> {
  readonly locator: SecretLocator
  readonly secret: Secret
  readonly key: string
}

/** The generator used when a definition does not provide one. */
// The default generator is a value, not a curried pipeline.
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature
export const defaultSecretGenerator: SecretGenerator = (secret, locator) =>
  promptSecret(secret, locator)

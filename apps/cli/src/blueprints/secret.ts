// `randomBytes` is synchronous and needs no service; the CLI only runs on Node.
// oxlint-disable-next-line effecttsgo/node-builtin-import
import { randomBytes } from 'node:crypto'

import * as Prompt from 'effect/cli/Prompt'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import type * as Path from 'effect/Path'
import * as CommandLine from 'effect/process/CommandLine'
import * as Redacted from 'effect/Redacted'
import * as Schema from 'effect/Schema'
import * as Stream from 'effect/Stream'
import * as String from 'effect/String'
import type * as Terminal from 'effect/Terminal'

import type { TofuStage } from '#/blueprints/tofu.ts'
import { CommandRunError, CommandRunner } from '#/services/command-runner.ts'
import type { CommandExitNonZero } from '#/services/command-runner.ts'

/** The host, user, or stage a secret belongs to; it also makes prompts specific. */
export type SecretLocator =
  | { readonly kind: 'host'; readonly name: string }
  | { readonly kind: 'user'; readonly name: string }
  | { readonly kind: 'tofu'; readonly stage: TofuStage }

/** Produces one secret value without exposing it in argv, logs, or errors. */
export type SecretGeneration = Effect.Effect<
  string,
  Terminal.QuitError | CommandExitNonZero | CommandRunError,
  FileSystem.FileSystem | Path.Path | Terminal.Terminal | CommandRunner
>

/** Produces one value from a definition and its locator. */
export type SecretGenerator = (
  secret: Omit<SecretDefinition, 'generator'>,
  locator: SecretLocator,
) => SecretGeneration

export interface SecretDefinition {
  readonly description: string
  /** Whether the prompt hides the typed value. */
  readonly redact: boolean
  readonly generator?: SecretGenerator
}

type Validator = (value: string) => Effect.Effect<string, string>

const validateWith =
  (schema: Schema.Schema<string>, message: string): Validator =>
  (value) =>
    Schema.is(schema)(value) ? Effect.succeed(value) : Effect.fail(message)

const promptValue = (
  secret: Omit<SecretDefinition, 'generator'>,
  locator: SecretLocator,
  validate: Validator,
): SecretGeneration => {
  const target =
    locator.kind === 'host'
      ? `host ${locator.name}`
      : locator.kind === 'user'
        ? `user ${locator.name}`
        : `the ${locator.stage} stage`
  const message = `${secret.description} for ${target}`

  return Prompt.run(
    secret.redact
      ? Prompt.Password({ message, validate }).pipe(Prompt.map(Redacted.value))
      : Prompt.String({ message, validate }),
  )
}

/** The generator used when a definition does not provide one. */
// The default generator is a value, not a curried pipeline.
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature
export const defaultSecretGenerator: SecretGenerator = (secret, locator) =>
  promptValue(secret, locator, validateWith(Schema.NonEmptyString, 'A value is required'))

const confirmedSecret =
  (
    description?: string,
    validate: Validator = validateWith(Schema.NonEmptyString, 'A value is required'),
  ): SecretGenerator =>
  (secret, locator) =>
    Effect.gen(function* () {
      const label = description ?? secret.description

      while (true) {
        const first = yield* promptValue({ ...secret, description: label }, locator, validate)
        const second = yield* promptValue(
          { ...secret, description: `Confirm ${label}` },
          locator,
          validate,
        )

        if (first === second) {
          return first
        }

        yield* Console.log('Values did not match; try again.')
      }
    })

const vaultwardenAdminToken: SecretDefinition = {
  description: 'Vaultwarden admin token (Argon2id PHC hash)',
  redact: true,
  generator: (secret, locator) =>
    Effect.gen(function* () {
      const password = yield* confirmedSecret(
        'Vaultwarden admin password',
        validateWith(
          Schema.String.check(Schema.isMinLength(8)),
          'Use a password of at least 8 characters',
        ),
      )(secret, locator)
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
    }),
}

/**
 * How each supported secret key is produced. A new key needs an entry here
 * before `ordo host deploy` or `ordo tofu` can generate it.
 */
export const secretDefinitions = {
  restic_password: {
    description: 'Restic repository password',
    redact: true,
    generator: confirmedSecret(),
  },
  vaultwarden_admin_token: vaultwardenAdminToken,
  smtp_password: { description: 'SMTP password', redact: true },
  tailscale_auth_key: { description: 'Tailscale auth key', redact: true },
  cloudflare_api_token: { description: 'Cloudflare API token', redact: true },
  github_authentication_only_token: {
    description: 'GitHub authentication-only token',
    redact: true,
  },
  AWS_ACCESS_KEY_ID: { description: 'AWS access key ID', redact: false },
  AWS_ENDPOINT_URL_S3: { description: 'S3 endpoint URL', redact: false },
  AWS_SECRET_ACCESS_KEY: { description: 'AWS secret access key', redact: true },
  CLOUDFLARE_ACCOUNT_ID: { description: 'Cloudflare account ID', redact: false },
  CLOUDFLARE_API_TOKEN: { description: 'Cloudflare API token', redact: true },
  SPACESHIP_API_KEY: { description: 'Spaceship API key', redact: true },
  SPACESHIP_API_SECRET: { description: 'Spaceship API secret', redact: true },
  TAILSCALE_OAUTH_CLIENT_ID: { description: 'Tailscale OAuth client ID', redact: false },
  TAILSCALE_OAUTH_CLIENT_SECRET: { description: 'Tailscale OAuth client secret', redact: true },
} as const satisfies Readonly<Record<string, SecretDefinition>>

/** Every secret key with a definition in `secretDefinitions`. */
export type SecretKey = keyof typeof secretDefinitions

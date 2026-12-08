// `randomBytes` is synchronous and needs no service; the CLI only runs on Node.
// oxlint-disable-next-line effecttsgo/node-builtin-import
import { randomBytes } from 'node:crypto'

import * as Prompt from 'effect/cli/Prompt'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import type * as Path from 'effect/Path'
import * as CommandLine from 'effect/process/CommandLine'
import * as Record from 'effect/Record'
import * as Redacted from 'effect/Redacted'
import * as Stream from 'effect/Stream'
import * as String from 'effect/String'
import type * as Terminal from 'effect/Terminal'

import type { Host } from '#/models/host.ts'
import type { User } from '#/models/user.ts'
import { CommandExitNonZero, CommandRunError, CommandRunner } from '#/services/command-runner.ts'

/** The target a secret belongs to, used to make prompt instructions specific. */
export type SecretContext =
  | { readonly kind: 'host'; readonly host: Host }
  | { readonly kind: 'user'; readonly user: User }
  | { readonly kind: 'tofu'; readonly stage: TofuStage }

/** Produces one secret value without exposing it in argv, logs, or errors. */
export type SecretGeneration = Effect.Effect<
  string,
  Terminal.QuitError | CommandExitNonZero | CommandRunError,
  FileSystem.FileSystem | Path.Path | Terminal.Terminal | CommandRunner
>

export interface SecretDefinition {
  readonly description: string
  readonly generator: (context: SecretContext) => SecretGeneration
}

const targetLabel = (context: SecretContext): string => {
  switch (context.kind) {
    case 'host':
      return `host ${context.host.name}`
    case 'user':
      return `user ${context.user.name}`
    case 'tofu':
      return `the ${context.stage} stage`
  }
}

const textEncoder = new TextEncoder()

const requireValue = (value: string): Effect.Effect<string, string> =>
  value.length === 0 ? Effect.fail('A value is required') : Effect.succeed(value)

const validateVaultwardenPassword = (value: string): Effect.Effect<string, string> => {
  const length = textEncoder.encode(value).length
  return length >= 8 && length <= 127
    ? Effect.succeed(value)
    : Effect.fail('Use a password between 8 and 127 bytes')
}

const promptSecret = (
  message: string,
  validate: (value: string) => Effect.Effect<string, string> = requireValue,
): SecretGeneration =>
  Prompt.run(Prompt.Password({ message, validate })).pipe(
    Effect.map((value) => Redacted.value(value)),
  )

const promptText = (message: string): SecretGeneration =>
  Prompt.run(Prompt.String({ message, validate: requireValue }))

const promptConfirmedSecret = (
  message: string,
  validate: (value: string) => Effect.Effect<string, string> = requireValue,
): SecretGeneration =>
  Effect.gen(function* () {
    while (true) {
      const first = yield* promptSecret(message, validate)
      const second = yield* promptSecret(`Confirm ${message}`, validate)

      if (first === second) {
        return first
      }

      yield* Console.log('Values did not match; try again.')
    }
  })

const promptMessage = (key: string, description: string, context: SecretContext): string =>
  `${description} (${key}) for ${targetLabel(context)}`

const prompted = (key: string, description: string, visible = false): SecretDefinition => ({
  description,
  generator: (context) => {
    const message = promptMessage(key, description, context)
    return visible ? promptText(message) : promptSecret(message)
  },
})

/** Vaultwarden's official "bitwarden" Argon2id preset, as a PHC string. */
const vaultwardenPhcPattern = /^\$argon2id\$v=19\$m=65540,t=3,p=4\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/

/**
 * Hashes a user-chosen password with the official Argon2id preset. The salt is
 * public and goes in argv; the password only travels over stdin.
 */
const vaultwardenAdminToken: SecretDefinition = {
  description: 'Vaultwarden admin token (Argon2id PHC hash)',
  generator: (context) =>
    Effect.gen(function* () {
      const message = promptMessage(
        'vaultwarden_admin_token',
        'Vaultwarden admin password',
        context,
      )
      const password = yield* promptConfirmedSecret(message, validateVaultwardenPassword)
      const salt = randomBytes(32).toString('base64')
      const argon2Args = [salt, '-e', '-id', '-k', '65540', '-t', '3', '-p', '4', '-l', '32']
      const args = ['shell', 'nixpkgs#libargon2', '-c', 'argon2', ...argon2Args]
      const command = CommandLine.display(['nix', ...args])
      const runner = yield* CommandRunner
      const result = yield* runner.run('nix', args, {
        stdin: Stream.make(textEncoder.encode(password)),
      })

      if (result.exitCode !== 0) {
        return yield* CommandExitNonZero.make({
          command,
          exitCode: result.exitCode,
          stderr: result.stderr,
        })
      }

      const hash = String.trimEnd(result.stdout)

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
 * How each supported sops key is produced. A new sops key needs an entry here
 * before `ordo host deploy` or `ordo tofu` can generate it.
 */
export const secretDefinitions: Readonly<Record<string, SecretDefinition>> = {
  restic_password: {
    description: 'Restic repository password',
    generator: (context) =>
      promptConfirmedSecret(
        promptMessage('restic_password', 'Restic repository password', context),
      ),
  },
  vaultwarden_admin_token: vaultwardenAdminToken,
  smtp_password: prompted('smtp_password', 'SMTP password'),
  tailscale_auth_key: prompted('tailscale_auth_key', 'Tailscale auth key'),
  cloudflare_api_token: prompted('cloudflare_api_token', 'Cloudflare API token'),
  github_authentication_only_token: prompted(
    'github_authentication_only_token',
    'GitHub authentication-only token',
  ),
  AWS_ACCESS_KEY_ID: prompted('AWS_ACCESS_KEY_ID', 'AWS access key ID', true),
  AWS_ENDPOINT_URL_S3: prompted('AWS_ENDPOINT_URL_S3', 'S3 endpoint URL', true),
  AWS_SECRET_ACCESS_KEY: prompted('AWS_SECRET_ACCESS_KEY', 'AWS secret access key'),
  CLOUDFLARE_ACCOUNT_ID: prompted('CLOUDFLARE_ACCOUNT_ID', 'Cloudflare account ID', true),
  CLOUDFLARE_API_TOKEN: prompted('CLOUDFLARE_API_TOKEN', 'Cloudflare API token'),
  SPACESHIP_API_KEY: prompted('SPACESHIP_API_KEY', 'Spaceship API key'),
  SPACESHIP_API_SECRET: prompted('SPACESHIP_API_SECRET', 'Spaceship API secret'),
  TAILSCALE_OAUTH_CLIENT_ID: prompted(
    'TAILSCALE_OAUTH_CLIENT_ID',
    'Tailscale OAuth client ID',
    true,
  ),
  TAILSCALE_OAUTH_CLIENT_SECRET: prompted(
    'TAILSCALE_OAUTH_CLIENT_SECRET',
    'Tailscale OAuth client secret',
  ),
}

/** The credentials each OpenTofu stage reads from its sops file. */
export const tofuSecretKeys = {
  foundation: [
    'AWS_ACCESS_KEY_ID',
    'AWS_ENDPOINT_URL_S3',
    'AWS_SECRET_ACCESS_KEY',
    'CLOUDFLARE_ACCOUNT_ID',
    'CLOUDFLARE_API_TOKEN',
    'SPACESHIP_API_KEY',
    'SPACESHIP_API_SECRET',
    'TAILSCALE_OAUTH_CLIENT_ID',
    'TAILSCALE_OAUTH_CLIENT_SECRET',
  ],
  platform: [
    'AWS_ACCESS_KEY_ID',
    'AWS_ENDPOINT_URL_S3',
    'AWS_SECRET_ACCESS_KEY',
    'CLOUDFLARE_ACCOUNT_ID',
    'CLOUDFLARE_API_TOKEN',
    'TAILSCALE_OAUTH_CLIENT_ID',
    'TAILSCALE_OAUTH_CLIENT_SECRET',
  ],
} as const satisfies Readonly<Record<string, ReadonlyArray<string>>>

/** The OpenTofu stages declared by `tofuSecretKeys`. */
export type TofuStage = keyof typeof tofuSecretKeys

/** The OpenTofu stages in declaration order. */
export const TOFU_STAGES: ReadonlyArray<TofuStage> = Record.keys(tofuSecretKeys)

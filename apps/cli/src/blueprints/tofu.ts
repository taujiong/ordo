import * as Record from 'effect/Record'

import type { SecretKey } from '#/blueprints/secret.ts'

/** The credentials one OpenTofu stage requires from its sops file. */
export interface TofuStageDefinition {
  readonly requiredSecrets: ReadonlyArray<SecretKey>
}

/** The credentials each OpenTofu stage reads from its sops file. */
export const tofuStageDefinitions = {
  foundation: {
    requiredSecrets: [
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
  },
  platform: {
    requiredSecrets: [
      'AWS_ACCESS_KEY_ID',
      'AWS_ENDPOINT_URL_S3',
      'AWS_SECRET_ACCESS_KEY',
      'CLOUDFLARE_ACCOUNT_ID',
      'CLOUDFLARE_API_TOKEN',
      'TAILSCALE_OAUTH_CLIENT_ID',
      'TAILSCALE_OAUTH_CLIENT_SECRET',
    ],
  },
} as const satisfies Readonly<Record<string, TofuStageDefinition>>

/** The OpenTofu stages declared by `tofuStageDefinitions`. */
export type TofuStage = keyof typeof tofuStageDefinitions

/** The OpenTofu stages in declaration order. */
export const TOFU_STAGES: ReadonlyArray<TofuStage> = Record.keys(tofuStageDefinitions)

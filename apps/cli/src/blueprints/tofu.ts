import type { SecretBinding, SecretId } from '#/blueprints/secret.ts'

/** The credentials one OpenTofu stage requires from its sops file. */
export interface TofuStageDefinition {
  readonly requiredSecrets: ReadonlyArray<SecretBinding>
}

/** The OpenTofu stages in declaration order. */
export const TOFU_STAGES = ['foundation', 'platform'] as const

/** The OpenTofu stages declared by `tofuStageDefinitions`. */
export type TofuStage = (typeof TOFU_STAGES)[number]

const bind = (stage: TofuStage, secret: SecretId, key: string): SecretBinding => ({
  locator: { kind: 'tofu', key: stage },
  secret,
  key,
})

/** The credentials each OpenTofu stage reads from its sops file. */
export const tofuStageDefinitions = {
  foundation: {
    requiredSecrets: [
      bind('foundation', 'aws_access_key_id', 'AWS_ACCESS_KEY_ID'),
      bind('foundation', 'aws_endpoint_url_s3', 'AWS_ENDPOINT_URL_S3'),
      bind('foundation', 'aws_secret_access_key', 'AWS_SECRET_ACCESS_KEY'),
      bind('foundation', 'cloudflare_account_id', 'CLOUDFLARE_ACCOUNT_ID'),
      bind('foundation', 'cloudflare_api_token', 'CLOUDFLARE_API_TOKEN'),
      bind('foundation', 'spaceship_api_key', 'SPACESHIP_API_KEY'),
      bind('foundation', 'spaceship_api_secret', 'SPACESHIP_API_SECRET'),
      bind('foundation', 'tailscale_oauth_client_id', 'TAILSCALE_OAUTH_CLIENT_ID'),
      bind('foundation', 'tailscale_oauth_client_secret', 'TAILSCALE_OAUTH_CLIENT_SECRET'),
    ],
  },
  platform: {
    requiredSecrets: [
      bind('platform', 'aws_access_key_id', 'AWS_ACCESS_KEY_ID'),
      bind('platform', 'aws_endpoint_url_s3', 'AWS_ENDPOINT_URL_S3'),
      bind('platform', 'aws_secret_access_key', 'AWS_SECRET_ACCESS_KEY'),
      bind('platform', 'cloudflare_account_id', 'CLOUDFLARE_ACCOUNT_ID'),
      bind('platform', 'cloudflare_api_token', 'CLOUDFLARE_API_TOKEN'),
      bind('platform', 'tailscale_oauth_client_id', 'TAILSCALE_OAUTH_CLIENT_ID'),
      bind('platform', 'tailscale_oauth_client_secret', 'TAILSCALE_OAUTH_CLIENT_SECRET'),
    ],
  },
} as const satisfies Readonly<Record<TofuStage, TofuStageDefinition>>

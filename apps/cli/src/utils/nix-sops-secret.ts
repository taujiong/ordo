import * as Array from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as Order from 'effect/Order'
import * as Schema from 'effect/Schema'

import type { SecretLocator } from '#/blueprints/secret.ts'
import type { Host } from '#/models/host.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandExitNonZero, CommandRunError } from '#/services/command-runner.ts'
import type { SecretRequirement } from '#/services/secret.ts'
import { WorkspaceService } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'

export type SecretRequirementError = CommandExitNonZero | CommandRunError | WorkspaceNotFound

/** The services sops-key discovery needs from its callers. */
export type SecretDiscoveryRequirements = WorkspaceService | CommandRunner

/** The `nix eval` expression: one entry per sops secret with its effective key and file. */
const nixSopsSecretsExpression =
  's: map (name: let v = s.${name}; in { key = if v.key == null then name else v.key; file = toString v.sopsFile; }) (builtins.attrNames s)'

const nixSecretSchema = Schema.Struct({ key: Schema.String, file: Schema.String })

type NixSecret = typeof nixSecretSchema.Type

/** A locator for the host and user sops files that Nix discovery can report. */
type NixSecretLocator = Exclude<SecretLocator, { kind: 'tofu' }>

const parseLocator = (file: string): NixSecretLocator => {
  const match = /\/secrets\/(hosts|users)\/([^/]+)\.yaml$/.exec(file)
  const kind = match?.[1]
  const name = match?.[2]

  if (kind === 'hosts' && name !== undefined) {
    return { kind: 'host', name }
  }

  if (kind === 'users' && name !== undefined) {
    return { kind: 'user', name }
  }

  // Nix discovery only reads host and user sops files.
  throw new Error(`Cannot parse a secret locator from '${file}'`)
}

const locatorKey = (locator: NixSecretLocator): string => `${locator.kind}\u0000${locator.name}`

const readRequirements = (
  attr: string,
): Effect.Effect<
  ReadonlyArray<SecretRequirement>,
  SecretRequirementError,
  SecretDiscoveryRequirements
> =>
  Effect.gen(function* () {
    const workspaceService = yield* WorkspaceService
    const commandRunner = yield* CommandRunner
    const root = yield* workspaceService.root
    const configRoot = yield* workspaceService.configRoot

    const args = [
      'eval',
      '--json',
      '--no-write-lock-file',
      attr,
      '--override-input',
      'configRoot',
      `path:${configRoot}`,
      '--apply',
      nixSopsSecretsExpression,
    ]

    const result = yield* commandRunner.run('nix', args, { cwd: root, throwOnExitNonZero: true })

    // The expression is ours, so a malformed or non-JSON result is a defect.
    const decoded: ReadonlyArray<NixSecret> = yield* Schema.decodeEffect(
      Schema.fromJsonString(nixSecretSchema.pipe(Schema.Array)),
    )(result.stdout).pipe(Effect.orDie)

    const requirements = Array.map(decoded, (secret) => ({
      locator: parseLocator(secret.file),
      key: secret.key,
    }))
    const unique = Array.dedupeWith(
      requirements,
      (left, right) =>
        locatorKey(left.locator) === locatorKey(right.locator) && left.key === right.key,
    )

    return Array.sortWith(
      unique,
      (requirement) => `${locatorKey(requirement.locator)}\u0000${requirement.key}`,
      Order.String,
    )
  })

/** Lists the sops keys a host's system configuration requires. */
export const hostSecretRequirements = (
  host: Host,
): Effect.Effect<
  ReadonlyArray<SecretRequirement>,
  SecretRequirementError,
  SecretDiscoveryRequirements
> => readRequirements(`.#${host.nixSystemConfigurationAttr}.${host.name}.config.sops.secrets`)

/** Lists the sops keys the host user's home-manager configuration requires. */
export const userSecretRequirements = (
  host: Host,
): Effect.Effect<
  ReadonlyArray<SecretRequirement>,
  SecretRequirementError,
  SecretDiscoveryRequirements
> =>
  readRequirements(
    `.#${host.nixSystemConfigurationAttr}.${host.name}.config.home-manager.users.${host.accountName}.sops.secrets`,
  )

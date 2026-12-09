import * as Array from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as Order from 'effect/Order'
import * as CommandLine from 'effect/process/CommandLine'
import * as Schema from 'effect/Schema'

import type { Host } from '#/models/host.ts'
import { CommandExitNonZero, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunError } from '#/services/command-runner.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'

/** A sops key required by one secret file, with the file relative to config/secrets. */
export interface SecretRequirement {
  readonly file: string
  readonly key: string
}

export class SecretRequirementPathError extends Schema.TaggedError<
  SecretRequirementPathError,
  {}
>()('SecretRequirementPathError', { file: Schema.String }) {
  override get message() {
    return `Cannot resolve the sops secret file '${this.file}': expected a path under secrets/`
  }
}

export type SecretRequirementError =
  | CommandExitNonZero
  | CommandRunError
  | SecretRequirementPathError
  | WorkspaceNotFound

/** The services sops-key discovery needs from its callers. */
export type SecretDiscoveryRequirements = Workspace | CommandRunner

/** The `nix eval` expression: one entry per sops secret with its effective key and file. */
const nixSopsSecretsExpression =
  's: map (name: let v = s.${name}; in { key = if v.key == null then name else v.key; file = toString v.sopsFile; }) (builtins.attrNames s)'

const nixSecretSchema = Schema.Struct({ key: Schema.String, file: Schema.String })

const nixSecretListSchema = Schema.Array(nixSecretSchema)

/** The path under `secrets/` that the CLI uses as a workspace-relative secret id. */
const secretFilePattern = /\/secrets\/(.+)$/

const readRequirements = (
  attr: string,
): Effect.Effect<
  ReadonlyArray<SecretRequirement>,
  SecretRequirementError,
  SecretDiscoveryRequirements
> =>
  Effect.gen(function* () {
    const workspace = yield* Workspace
    const runner = yield* CommandRunner
    const root = yield* workspace.root
    const configRoot = yield* workspace.configRoot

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

    const result = yield* runner.run('nix', args, { cwd: root })

    if (result.exitCode !== 0) {
      return yield* CommandExitNonZero.make({
        command: CommandLine.display(['nix', ...args]),
        exitCode: result.exitCode,
        stderr: result.stderr,
      })
    }

    // The expression is ours, so a malformed or non-JSON result is a defect.
    const decoded = yield* Schema.decodeEffect(Schema.fromJsonString(nixSecretListSchema))(
      result.stdout,
    ).pipe(Effect.orDie)

    const requirements: Array<SecretRequirement> = []

    for (const secret of decoded) {
      const suffix = secretFilePattern.exec(secret.file)?.[1]

      if (suffix === undefined) {
        return yield* SecretRequirementPathError.make({ file: secret.file })
      }

      requirements.push({ file: suffix, key: secret.key })
    }

    const unique = Array.dedupeWith(
      requirements,
      (left, right) => left.file === right.file && left.key === right.key,
    )

    return Array.sortWith(unique, (item) => `${item.file}\u0000${item.key}`, Order.String)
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

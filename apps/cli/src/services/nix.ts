import * as Array from 'effect/Array'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Order from 'effect/Order'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'
import type * as Scope from 'effect/Scope'

import type { SecretLocator } from '#/blueprints/secret.ts'
import type { Host } from '#/models/host.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import type { SecretRequirement } from '#/services/secret.ts'
import { WorkspaceService } from '#/services/workspace.ts'

/** The deployment tree could not be assembled or copied. */
export class NixPrepareError extends Schema.TaggedError<NixPrepareError, {}>()('NixPrepareError', {
  cause: Schema.ErrorInstance(),
}) {
  override get message() {
    return `The Nix deployment tree could not be prepared:\n  ${this.cause.message}`
  }
}

/** Sops secret discovery failed for a host; `cause` carries the dependency failure. */
export class SopsDiscoveryError extends Schema.TaggedError<SopsDiscoveryError, {}>()(
  'SopsDiscoveryError',
  {
    host: Schema.String,
    cause: Schema.ErrorInstance(),
  },
) {
  override get message() {
    return `Failed to discover sops secrets for host '${this.host}':\n  ${this.cause.message}`
  }
}

/** The sops keys a host and its resolved home-manager user require. */
export interface SopsSecretRequirements {
  readonly host: ReadonlyArray<SecretRequirement>
  readonly user: ReadonlyArray<SecretRequirement>
}

export interface NixApi {
  /** Copies the deployment flake and the config into one self-contained flake root. */
  readonly prepare: Effect.Effect<string, NixPrepareError, Scope.Scope>
  /** The sops keys the host and user configuration require, from one `nix eval`. */
  readonly getSopsSecrets: (host: Host) => Effect.Effect<SopsSecretRequirements, SopsDiscoveryError>
}

export class NixService extends Context.Service<NixService, NixApi>()(
  '@ordo/cli/services/nix/NixService',
) {}

const nixSecretSchema = Schema.Struct({ key: Schema.String, file: Schema.String })

const nixSecretsSchema = Schema.Struct({
  host: Schema.Array(nixSecretSchema),
  user: Schema.Array(nixSecretSchema),
})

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

/** One evaluation returns both maps, so host and user discovery cannot diverge. */
const sopsSecretsExpression = (accountName: string): string =>
  `c: let f = s: map (name: let v = s.\${name}; in { key = if v.key == null then name else v.key; file = toString v.sopsFile; }) (builtins.attrNames s); in { host = f c.sops.secrets; user = f c.home-manager.users."${accountName}".sops.secrets; }`

const toRequirements = (secrets: ReadonlyArray<NixSecret>): ReadonlyArray<SecretRequirement> => {
  const requirements = Array.map(secrets, (secret) => ({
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
}

export const NixLive = Layer.effect(
  NixService,
  Effect.gen(function* () {
    const workspaceService = yield* WorkspaceService
    const commandRunner = yield* CommandRunner
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const prepare = Effect.gen(function* () {
      const root = yield* workspaceService.root
      const nixDirectory = path.join(root, 'nix')
      const lockFile = path.join(nixDirectory, 'flake.lock')
      const target = yield* fileSystem.makeTempDirectoryScoped({ prefix: 'ordo-nix-' })

      const lockExists = yield* fileSystem.exists(lockFile)
      if (!lockExists) {
        return yield* NixPrepareError.make({
          cause: new Error(`Missing the deployment flake lock at ${lockFile}`),
        })
      }

      // Flatten the deployment flake into the temporary root so it is self-contained.
      yield* fileSystem.copy(nixDirectory, target)
      yield* fileSystem.copy(path.join(root, 'config'), path.join(target, 'config'))

      return target
    }).pipe(
      Effect.mapError((cause) =>
        Schema.is(NixPrepareError)(cause) ? cause : NixPrepareError.make({ cause }),
      ),
    )

    const getSopsSecrets = (
      host: Host,
    ): Effect.Effect<SopsSecretRequirements, SopsDiscoveryError> =>
      Effect.gen(function* () {
        const root = yield* workspaceService.root
        const result = yield* commandRunner.run(
          'nix',
          [
            'eval',
            '--json',
            '--no-write-lock-file',
            `path:${path.join(root, 'nix')}#${host.nixSystemConfigurationAttr}.${host.name}.config`,
            '--override-input',
            'configRoot',
            `path:${path.join(root, 'config')}`,
            '--apply',
            sopsSecretsExpression(host.accountName),
          ],
          { cwd: path.join(root, 'nix'), throwOnExitNonZero: true },
        )

        // The expression is ours, so malformed or non-JSON output is a defect.
        const decoded = yield* Schema.decodeEffect(Schema.fromJsonString(nixSecretsSchema))(
          result.stdout,
        ).pipe(Effect.orDie)

        return {
          host: toRequirements(decoded.host),
          user: toRequirements(decoded.user),
        }
      }).pipe(
        // Keep the service contract independent of the dependency errors that produced it.
        Effect.mapError((cause) => SopsDiscoveryError.make({ host: host.name, cause })),
      )

    return NixService.of({ prepare, getSopsSecrets })
  }),
)

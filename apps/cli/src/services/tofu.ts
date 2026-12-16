import * as Array from 'effect/Array'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Formatter from 'effect/Formatter'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Order from 'effect/Order'
import * as Path from 'effect/Path'
import * as Record from 'effect/Record'
import * as Schema from 'effect/Schema'
import * as String from 'effect/String'

import { tofuStageDefinitions } from '#/blueprints/tofu.ts'
import type { TofuStage } from '#/blueprints/tofu.ts'
import type { ManifestData } from '#/models/manifest.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import { ManifestService } from '#/services/manifest.ts'
import { SecretService } from '#/services/secret.ts'
import { WorkspaceService } from '#/services/workspace.ts'

/** Commands that never read credentials from the environment. */
const credentialFreeCommands = new Set(['validate', 'fmt', 'version'])

/** The generated `config/tofu.json` input. */
interface TofuManifest {
  readonly network: { readonly domain: string }
  readonly hosts: Readonly<Record<string, Record<string, never>>>
  readonly tailscale: { readonly exitNodes: ReadonlyArray<string> }
}

/** Build the generated tofu.json input from the decoded manifest. */
const renderTofuManifest = (data: ManifestData): TofuManifest => {
  const hosts: Record<string, Record<string, never>> = {}

  for (const hostName of Record.keys(data.hosts)) {
    hosts[hostName] = {}
  }

  return {
    network: { domain: data.static.network.domain },
    hosts,
    tailscale: {
      exitNodes: Array.sort(
        Array.filter(Record.keys(data.hosts), (hostName) => {
          const tailscale = data.hosts[hostName]?.nixHostConfigurations.custom.tailscale
          return tailscale?.enable === true && tailscale.advertiseExitNode === true
        }),
        Order.String,
      ),
    },
  }
}

const needsCredentials = (args: ReadonlyArray<string>): boolean => {
  const command = Option.getOrUndefined(Array.head(args))
  return (
    command !== undefined &&
    !String.startsWith('-')(command) &&
    !credentialFreeCommands.has(command) &&
    !(command === 'init' && Array.some(args, (arg) => arg === '-backend=false'))
  )
}

/** The OpenTofu invocation failed; `cause` carries the dependency failure. */
export class TofuInvocationError extends Schema.TaggedError<TofuInvocationError, {}>()(
  'TofuInvocationError',
  {
    stage: Schema.String,
    cause: Schema.ErrorInstance(),
  },
) {
  override get message() {
    return `Failed to run OpenTofu for the ${this.stage} stage:\n  ${this.cause.message}`
  }
}

/** The tofu.json input could not be generated. */
export class TofuManifestError extends Schema.TaggedError<TofuManifestError, {}>()(
  'TofuManifestError',
  {
    cause: Schema.ErrorInstance(),
  },
) {
  override get message() {
    return `The OpenTofu manifest could not be generated:\n  ${this.cause.message}`
  }
}

export type TofuError = TofuInvocationError

export interface TofuApi {
  /** Generates `config/tofu.json` from `config/manifest.yaml` and returns its path. */
  readonly generateManifest: Effect.Effect<string, TofuManifestError>
  readonly invokeTofu: (
    stage: TofuStage,
    args: ReadonlyArray<string>,
  ) => Effect.Effect<void, TofuError>
}

export class TofuService extends Context.Service<TofuService, TofuApi>()(
  '@ordo/cli/services/tofu/TofuService',
) {}

export const TofuLive = Layer.effect(
  TofuService,
  Effect.gen(function* () {
    const workspaceService = yield* WorkspaceService
    const commandRunner = yield* CommandRunner
    const manifestService = yield* ManifestService
    const secretService = yield* SecretService
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const generateManifest = Effect.gen(function* () {
      const manifest = yield* manifestService.resolveManifest
      const configRoot = yield* workspaceService.configRoot
      const file = path.join(configRoot, 'tofu.json')

      yield* fileSystem.writeFileString(
        file,
        `${Formatter.formatJson(renderTofuManifest(manifest.source), { space: 2 })}\n`,
      )

      return file
    }).pipe(
      // Keep the service contract independent of the dependency errors that produced it.
      Effect.mapError((cause) => TofuManifestError.make({ cause })),
    )

    const invokeTofu = (
      stage: TofuStage,
      args: ReadonlyArray<string>,
    ): Effect.Effect<void, TofuError> =>
      Effect.gen(function* () {
        const command = Option.getOrUndefined(Array.head(args))
        const readsConfig =
          command !== undefined &&
          !String.startsWith('-')(command) &&
          command !== 'fmt' &&
          command !== 'version'

        if (readsConfig) {
          const configRoot = yield* workspaceService.configRoot
          const manifestExists = yield* fileSystem.exists(path.join(configRoot, 'manifest.yaml'))
          // A guest bootstrap runs `init -backend=false` without a private config. Every
          // other config-reading command needs the generated file, so fail with a clear
          // manifest error instead of OpenTofu's missing-tofu.json error.
          const initializesWithoutBackend =
            command === 'init' && Array.some(args, (arg) => arg === '-backend=false')

          if (manifestExists || !initializesWithoutBackend) {
            yield* generateManifest
            yield* secretService.generateConfig
          }
        }

        const useSecrets = needsCredentials(args)
        const locator = { kind: 'tofu', stage } as const

        if (useSecrets) {
          yield* secretService.ensure(
            Array.map(tofuStageDefinitions[stage].requiredSecrets, (key) => ({ locator, key })),
          )
        }

        const root = yield* workspaceService.root
        const secrets = useSecrets ? yield* secretService.decrypt(locator) : undefined

        yield* commandRunner.execute('tofu', args, {
          cwd: path.join(root, `opentofu/${stage}`),
          ...(secrets === undefined ? {} : { env: { ...secrets }, extendEnv: true }),
          stdin: 'inherit',
          stdout: 'inherit',
          stderr: 'inherit',
        })
      }).pipe(
        // Keep the service contract independent of the dependency errors that produced it.
        Effect.mapError((cause) => TofuInvocationError.make({ stage, cause })),
      )

    return TofuService.of({ generateManifest, invokeTofu })
  }),
)

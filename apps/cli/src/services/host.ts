import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'

import type { Host } from '#/models/host.ts'
import type { Manifest } from '#/models/manifest.ts'
import { UserService } from '#/services/user.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'
import type { ValidationIssue } from '#/utils/validate.ts'

export interface HostServiceApi {
  readonly validate: (
    manifest: Manifest,
    host: Host,
  ) => Effect.Effect<ReadonlyArray<ValidationIssue>, WorkspaceNotFound>
}

export class HostService extends Context.Service<HostService, HostServiceApi>()(
  '@ordo/cli/services/host/HostService',
) {}

export const HostServiceLive = Layer.effect(
  HostService,
  Effect.gen(function* () {
    const workspace = yield* Workspace
    const userService = yield* UserService
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const resolveFile = (segments: ReadonlyArray<string>) =>
      Effect.map(workspace.configRoot, (configRoot) => path.join(configRoot, ...segments))

    const resolveSecretFile = (host: Host) => resolveFile(['secrets', 'hosts', `${host.name}.yaml`])

    const resolveNixConfigFile = (host: Host) => resolveFile(['hosts', host.name, 'default.nix'])

    const resolveHostJsonFile = (host: Host) => resolveFile(['hosts', host.name, 'host.json'])

    const validate = (manifest: Manifest, host: Host) =>
      Effect.gen(function* () {
        const issues: Array<ValidationIssue> = []
        const files = [
          yield* resolveNixConfigFile(host),
          yield* resolveHostJsonFile(host),
          yield* resolveSecretFile(host),
        ]

        for (const file of files) {
          const exists = yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))
          if (!exists) {
            issues.push({
              code: 'missing-file',
              host: host.name,
              path: file,
              message: 'required file is missing',
            })
          }
        }

        const user = manifest.resolveUser(host.user.person)
        if (Option.isSome(user)) {
          issues.push(...(yield* userService.validate(host, user.value)))
        }

        return issues
      })

    return HostService.of({ validate })
  }),
)

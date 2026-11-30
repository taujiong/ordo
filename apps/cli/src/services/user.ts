import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'

import type { Host } from '#/models/host.ts'
import type { User } from '#/models/user.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'
import type { ValidationIssue } from '#/utils/validate.ts'

export interface UserServiceApi {
  readonly validate: (
    host: Host,
    user: User,
  ) => Effect.Effect<ReadonlyArray<ValidationIssue>, WorkspaceNotFound>
}

export class UserService extends Context.Service<UserService, UserServiceApi>()(
  '@ordo/cli/services/user/UserService',
) {}

export const UserServiceLive = Layer.effect(
  UserService,
  Effect.gen(function* () {
    const workspace = yield* Workspace
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    // `User.name` is the manifest person key; login-account overrides resolve in flake.nix.
    const resolveHomeNixFile = (host: Host, user: User) =>
      Effect.map(workspace.configRoot, (configRoot) =>
        path.join(configRoot, 'homes', `${user.name}@${host.name}.nix`),
      )

    const resolveSecretFile = (user: User) =>
      Effect.map(workspace.configRoot, (configRoot) =>
        path.join(configRoot, 'secrets', 'users', `${user.name}.yaml`),
      )

    const validate = (host: Host, user: User) =>
      Effect.gen(function* () {
        const issues: Array<ValidationIssue> = []
        const files = [yield* resolveHomeNixFile(host, user), yield* resolveSecretFile(user)]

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

        return issues
      })

    return UserService.of({ validate })
  }),
)

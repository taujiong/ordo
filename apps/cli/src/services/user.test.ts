import { expect, it } from '@effect/vitest'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'

import type { Host } from '#/models/host.ts'
import type { User } from '#/models/user.ts'
import { UserService, UserServiceLive } from '#/services/user.ts'
import { Workspace } from '#/services/workspace.ts'
import { makeWorkspace } from '#/test-support.ts'

const SSH_KEY =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com'

interface HarnessApi {
  readonly missing: Set<string>
}

class Harness extends Context.Service<Harness, HarnessApi>()(
  '@ordo/cli/services/user.test/Harness',
) {}

const HarnessLive = Layer.effect(
  Harness,
  Effect.sync(() => ({ missing: new Set<string>() })),
)

const FileSystemLive = Layer.effect(
  FileSystem.FileSystem,
  Effect.gen(function* () {
    const harness = yield* Harness
    return FileSystem.makeNoop({
      exists: (path) => Effect.succeed(!harness.missing.has(path)),
    })
  }),
)

const BaseLayer = Layer.mergeAll(
  Path.layer,
  Layer.succeed(Workspace, makeWorkspace(Effect.succeed('/repo'))),
  HarnessLive,
)
const FileSystemProvided = Layer.provideMerge(FileSystemLive, BaseLayer)
const TestLayer = Layer.provideMerge(UserServiceLive, FileSystemProvided)

const host: Host = {
  name: 'intel-nixos',
  system: 'x86_64-linux',
  user: { person: 'alice' },
}

const user: User = {
  name: 'alice',
  email: 'alice@example.com',
  sshPublicKey: SSH_KEY,
  authorizedUsers: [],
}

it.layer(TestLayer, { buildPerTest: true })('UserService', (it) => {
  it.effect('accepts an existing home and user secret', () =>
    Effect.gen(function* () {
      const service = yield* UserService

      const issues = yield* service.validate(host, user)
      expect(issues).toEqual([])
    }),
  )

  it.effect('reports a missing home Nix file individually', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      harness.missing.add('/repo/config/homes/alice@intel-nixos.nix')

      const service = yield* UserService
      const issues = yield* service.validate(host, user)

      expect(issues).toEqual([
        {
          code: 'missing-file',
          host: 'intel-nixos',
          path: '/repo/config/homes/alice@intel-nixos.nix',
          message: 'required file is missing',
        },
      ])
    }),
  )

  it.effect('reports a missing user secret individually', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      harness.missing.add('/repo/config/secrets/users/alice.yaml')

      const service = yield* UserService
      const issues = yield* service.validate(host, user)

      expect(issues).toEqual([
        {
          code: 'missing-file',
          host: 'intel-nixos',
          path: '/repo/config/secrets/users/alice.yaml',
          message: 'required file is missing',
        },
      ])
    }),
  )

  it.effect('reports a missing home Nix file and user secret', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      harness.missing.add('/repo/config/homes/alice@intel-nixos.nix')
      harness.missing.add('/repo/config/secrets/users/alice.yaml')

      const service = yield* UserService

      const issues = yield* service.validate(host, user)
      expect(issues).toEqual([
        {
          code: 'missing-file',
          host: 'intel-nixos',
          path: '/repo/config/homes/alice@intel-nixos.nix',
          message: 'required file is missing',
        },
        {
          code: 'missing-file',
          host: 'intel-nixos',
          path: '/repo/config/secrets/users/alice.yaml',
          message: 'required file is missing',
        },
      ])
    }),
  )
})

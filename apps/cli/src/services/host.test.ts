import { expect, it } from '@effect/vitest'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'

import type { Host } from '#/models/host.ts'
import { Manifest } from '#/models/manifest.ts'
import { HostService, HostServiceLive } from '#/services/host.ts'
import { UserServiceLive } from '#/services/user.ts'
import { Workspace } from '#/services/workspace.ts'
import { makeWorkspace } from '#/test-support.ts'

const SSH_KEY =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com'

interface HarnessApi {
  readonly missing: Set<string>
}

class Harness extends Context.Service<Harness, HarnessApi>()(
  '@ordo/cli/services/host.test/Harness',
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
const UserProvided = Layer.provideMerge(UserServiceLive, FileSystemProvided)
const TestLayer = Layer.provideMerge(HostServiceLive, UserProvided)

const host: Host = {
  name: 'intel-nixos',
  system: 'x86_64-linux',
  user: { person: 'alice' },
}

const manifestData = {
  home: { timeZone: 'UTC' },
  static: {
    network: { domain: 'example.com' },
    smtp: { host: 'smtp.example.com', user: 'alice', starttlsPort: 587 },
  },
  hosts: { 'intel-nixos': { system: 'x86_64-linux', user: { person: 'alice' } } },
  users: {
    alice: {
      email: 'alice@example.com',
      sshPublicKey: SSH_KEY,
      authorizedUsers: [],
    },
  },
} as const

it.layer(TestLayer, { buildPerTest: true })('HostService', (it) => {
  it.effect('accepts a host with every required file', () =>
    Effect.gen(function* () {
      const service = yield* HostService
      const manifest = yield* Manifest.fromUnknown(manifestData)

      const issues = yield* service.validate(manifest, host)
      expect(issues).toEqual([])
    }),
  )

  it.effect('reports missing host files', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      harness.missing.add('/repo/config/hosts/intel-nixos/default.nix')

      const service = yield* HostService
      const manifest = yield* Manifest.fromUnknown(manifestData)

      const issues = yield* service.validate(manifest, host)
      expect(issues).toEqual([
        {
          code: 'missing-file',
          host: 'intel-nixos',
          path: '/repo/config/hosts/intel-nixos/default.nix',
          message: 'required file is missing',
        },
      ])
    }),
  )

  it.effect('reports host.json and host secret files individually', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      const service = yield* HostService
      const manifest = yield* Manifest.fromUnknown(manifestData)

      harness.missing.add('/repo/config/hosts/intel-nixos/host.json')
      const hostJsonIssues = yield* service.validate(manifest, host)
      expect(hostJsonIssues).toEqual([
        {
          code: 'missing-file',
          host: 'intel-nixos',
          path: '/repo/config/hosts/intel-nixos/host.json',
          message: 'required file is missing',
        },
      ])

      harness.missing.clear()
      harness.missing.add('/repo/config/secrets/hosts/intel-nixos.yaml')
      const secretIssues = yield* service.validate(manifest, host)
      expect(secretIssues).toEqual([
        {
          code: 'missing-file',
          host: 'intel-nixos',
          path: '/repo/config/secrets/hosts/intel-nixos.yaml',
          message: 'required file is missing',
        },
      ])
    }),
  )

  it.effect('delegates the home and user secret checks to UserService', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      harness.missing.add('/repo/config/homes/alice@intel-nixos.json')
      harness.missing.add('/repo/config/secrets/users/alice.yaml')

      const service = yield* HostService
      const manifest = yield* Manifest.fromUnknown(manifestData)

      const issues = yield* service.validate(manifest, host)
      expect(issues).toEqual([
        {
          code: 'missing-file',
          host: 'intel-nixos',
          path: '/repo/config/homes/alice@intel-nixos.json',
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

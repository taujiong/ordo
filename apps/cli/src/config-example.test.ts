import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as Record from 'effect/Record'
import * as Schema from 'effect/Schema'

import { Manifest } from '#/models/manifest.ts'
import { HostService, HostServiceLive } from '#/services/host.ts'
import { ManifestLive, ManifestService } from '#/services/manifest.ts'
import { UserServiceLive } from '#/services/user.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'

const exampleRoot = `${import.meta.dirname}/../../../config-example`

const workspace: WorkspaceApi = {
  root: Effect.succeed(exampleRoot),
  configRoot: Effect.succeed(exampleRoot),
  status: Effect.die('unused'),
}

const BaseLayer = Layer.mergeAll(Layer.succeed(Workspace, workspace), NodeServices.layer)
const UserLayer = Layer.provideMerge(UserServiceLive, BaseLayer)
const HostLayer = Layer.provideMerge(HostServiceLive, UserLayer)
const ManifestLayer = Layer.provideMerge(ManifestLive, BaseLayer)
const TestLayer = Layer.mergeAll(HostLayer, ManifestLayer)

const readExampleManifest = () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const text = yield* fs
      .readFileString(path.join(exampleRoot, 'manifest.json'))
      .pipe(Effect.orDie)
    const data = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(text).pipe(
      Effect.orDie,
    )

    return yield* Manifest.fromUnknown(data)
  })

it.layer(TestLayer, { buildPerTest: true })('config-example', (it) => {
  it.effect('decodes the tracked example manifest', () =>
    Effect.gen(function* () {
      const manifest = yield* readExampleManifest()

      expect(manifest.hostNames).toEqual(['intel-nixos', 'm1-mac'])
      expect(Record.keys(manifest.users).sort()).toEqual(['alice', 'bob'])
      expect(manifest.hosts['intel-nixos']?.system).toBe('x86_64-linux')
      expect(manifest.hosts['m1-mac']?.system).toBe('aarch64-darwin')
    }),
  )

  it.effect('has every file the CLI validates for each host', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const manifest = yield* readExampleManifest()
      const hostService = yield* HostService
      const manifestService = yield* ManifestService

      const referenceIssues = yield* manifestService.validate(manifest)
      expect(referenceIssues, 'manifest references').toEqual([])

      for (const name of manifest.hostNames) {
        const host = manifest.hosts[name]
        if (host === undefined) throw new Error(`missing host '${name}'`)

        const issues = yield* hostService.validate(manifest, host)
        expect(issues, `required files for ${name}`).toEqual([])
      }

      const sopsExists = yield* fs.exists(path.join(exampleRoot, '.sops.yaml'))
      expect(sopsExists).toBe(true)
    }),
  )

  it.effect('keeps a sops creation rule for every example secret', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const sopsConfig = yield* fs
        .readFileString(path.join(exampleRoot, '.sops.yaml'))
        .pipe(Effect.orDie)
      const secretFiles = [
        'secrets/hosts/intel-nixos.yaml',
        'secrets/hosts/m1-mac.yaml',
        'secrets/providers/opentofu.yaml',
        'secrets/users/alice.yaml',
        'secrets/users/bob.yaml',
      ]

      for (const file of secretFiles) {
        expect(sopsConfig, `creation rule for ${file}`).toContain(`^${file}$`)
      }

      const providerSecretExists = yield* fs.exists(
        path.join(exampleRoot, 'secrets/providers/opentofu.yaml'),
      )
      expect(providerSecretExists).toBe(true)
    }),
  )
})

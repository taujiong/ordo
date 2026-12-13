import { expect, it } from '@effect/vitest'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as PlatformError from 'effect/PlatformError'
import * as Schema from 'effect/Schema'

import type { ManifestData } from '#/models/manifest.ts'
import { ManifestService, ManifestLive } from '#/services/manifest.ts'
import type { ManifestError, ManifestInvalid } from '#/services/manifest.ts'
import { WorkspaceNotFound, WorkspaceService } from '#/services/workspace.ts'
import { makeWorkspace, nixosHost, validManifest } from '#/test-support.ts'

const MANIFEST_PATH = '/repo/config/manifest.json'

type ManifestReadError = ManifestError

type ReadFileString = (path: string) => Effect.Effect<string, PlatformError.PlatformError>

interface HarnessApi {
  readonly readPaths: string[]
  readFileString: ReadFileString
}

class Harness extends Context.Service<Harness, HarnessApi>()(
  '@ordo/cli/services/manifest.test/Harness',
) {}

const HarnessLive = Layer.effect(
  Harness,
  Effect.sync(() => {
    const readPaths: string[] = []

    return {
      readPaths,
      readFileString: () => Effect.die('readFileString was not configured'),
    }
  }),
)

const FileSystemLive = Layer.effect(
  FileSystem.FileSystem,
  Effect.gen(function* () {
    const harness = yield* Harness
    return FileSystem.makeNoop({ readFileString: (path) => harness.readFileString(path) })
  }),
)

const BaseLayer = Layer.mergeAll(
  Path.layer,
  Layer.succeed(WorkspaceService, makeWorkspace(Effect.succeed('/repo'))),
  HarnessLive,
)
const FileSystemProvided = Layer.provideMerge(FileSystemLive, BaseLayer)
const TestLayer = Layer.provideMerge(ManifestLive, FileSystemProvided)

const toJsonString = (value: unknown): Effect.Effect<string> =>
  Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(value).pipe(Effect.orDie)

const readManifest = (harness: HarnessApi, manifest: ManifestData = validManifest) =>
  Effect.gen(function* () {
    const text = yield* toJsonString(manifest)
    readText(harness, text)
  })

const readText = (harness: HarnessApi, text: string): void => {
  harness.readFileString = (path) =>
    Effect.sync(() => {
      harness.readPaths.push(path)
      return text
    })
}

const readUnreadable = (harness: HarnessApi): void => {
  harness.readFileString = () =>
    Effect.fail(
      PlatformError.systemError({
        _tag: 'NotFound',
        module: 'FileSystem',
        method: 'readFileString',
        pathOrDescriptor: MANIFEST_PATH,
      }),
    )
}

const expectManifestInvalid = (error: ManifestReadError): ManifestInvalid => {
  expect(error._tag).toBe('ManifestInvalid')
  if (error._tag !== 'ManifestInvalid') {
    throw new Error(`expected ManifestInvalid, got ${error._tag}`)
  }

  return error
}

const expectSchemaInvalid = (manifest: unknown, description: string) =>
  Effect.gen(function* () {
    const harness = yield* Harness
    const text = yield* toJsonString(manifest)
    readText(harness, text)

    const manifestService = yield* ManifestService
    const error = yield* manifestService.resolveManifest.pipe(Effect.flip)

    expect(error._tag, description).toBe('ManifestInvalid')
    expect(error.message, description).toContain(MANIFEST_PATH)
  })

it.layer(TestLayer, { buildPerTest: true })('manifest service', (it) => {
  it.effect('reads and sorts the host names from config/manifest.json', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      yield* readManifest(harness)

      const manifestService = yield* ManifestService
      const manifest = yield* manifestService.resolveManifest

      expect(manifest.hostNames).toEqual(['intel-nixos', 'm1-mac'])
      expect(harness.readPaths).toEqual([MANIFEST_PATH])
    }),
  )

  it.effect('reads the manifest only once per layer', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      yield* readManifest(harness)

      const manifestService = yield* ManifestService
      const first = yield* manifestService.resolveManifest
      const second = yield* manifestService.resolveManifest
      const host = first.resolveHost('intel-nixos')

      expect(first.hostNames).toEqual(['intel-nixos', 'm1-mac'])
      expect(second).toBe(first)
      expect(Option.map(host, (found) => found.name)).toEqual(Option.some('intel-nixos'))
      expect(harness.readPaths).toEqual([MANIFEST_PATH])
    }),
  )

  it.effect('resolves a host and reports an unknown host as empty', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      yield* readManifest(harness)

      const manifestService = yield* ManifestService
      const manifest = yield* manifestService.resolveManifest
      const found = manifest.resolveHost('m1-mac')
      const missing = manifest.resolveHost('missing')

      expect(Option.getOrThrow(found).isDarwin).toBe(true)
      expect(Option.isNone(missing)).toBe(true)
    }),
  )

  it.effect('accepts an empty host registry', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      yield* readManifest(harness, { ...validManifest, hosts: {} })

      const manifestService = yield* ManifestService
      const manifest = yield* manifestService.resolveManifest

      expect(manifest.hostNames).toEqual([])
    }),
  )

  it.effect('reports malformed JSON as ManifestInvalid', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      readText(harness, 'not json')

      const manifestService = yield* ManifestService
      const error = yield* manifestService.resolveManifest.pipe(Effect.flip)

      expectManifestInvalid(error)
      expect(error.message).toContain(MANIFEST_PATH)
    }),
  )

  it.effect('reports schema issues with manifest paths', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      yield* readManifest(harness, { ...validManifest, home: { timeZone: 'Mars/Olympus' } })

      const manifestService = yield* ManifestService
      const error = yield* manifestService.resolveManifest.pipe(Effect.flip)

      expect(expectManifestInvalid(error).message).toContain('home.timeZone')
      expect(error.message).toContain('expected an IANA time zone')
    }),
  )

  it.effect('rejects an unsupported host system', () =>
    expectSchemaInvalid(
      {
        ...validManifest,
        hosts: { 'intel-nixos': { ...nixosHost('alice'), system: 'mips-linux' } },
      },
      'an unsupported host system',
    ),
  )

  it.effect('rejects an excess property', () =>
    expectSchemaInvalid({ ...validManifest, extra: true }, 'an excess property'),
  )

  it.effect('reports an unreadable manifest as ManifestUnreadable', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      readUnreadable(harness)

      const manifestService = yield* ManifestService
      const error = yield* manifestService.resolveManifest.pipe(Effect.flip)

      expect(error._tag).toBe('ManifestUnreadable')
      expect(error.message).toContain('Failed to read the manifest')
    }),
  )
})

it.effect('wraps a workspace resolution failure', () => {
  const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })
  const workspace = WorkspaceService.of({
    root: Effect.fail(failure),
    configRoot: Effect.fail(failure),
  })
  const base = Layer.mergeAll(Path.layer, Layer.succeed(WorkspaceService, workspace), HarnessLive)
  const layer = Layer.provideMerge(ManifestLive, Layer.provideMerge(FileSystemLive, base))

  return Effect.gen(function* () {
    const manifestService = yield* ManifestService
    const error = yield* manifestService.resolveManifest.pipe(Effect.flip)

    expect(error._tag).toBe('ManifestNotFound')
    if (error._tag !== 'ManifestNotFound') return
    expect(error.cause).toBe(failure)
    expect(error.message).toContain('Failed to locate the manifest')
    expect(error.message).toContain('boom')
  }).pipe(
    // This test layer has no scoped resources, so building it per test is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(layer),
  )
})

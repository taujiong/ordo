import { expect, it } from '@effect/vitest'
import * as Array from 'effect/Array'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as PlatformError from 'effect/PlatformError'
import * as Schema from 'effect/Schema'
import * as String from 'effect/String'

import type { ManifestData } from '#/models/manifest.ts'
import { ManifestService, ManifestLive } from '#/services/manifest.ts'
import type { ManifestInvalid, ManifestUnreadable } from '#/services/manifest.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'
import { makeWorkspace, validManifest } from '#/test-support.ts'

const MANIFEST_PATH = '/repo/config/manifest.json'

type ManifestReadError = WorkspaceNotFound | ManifestUnreadable | ManifestInvalid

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
  Layer.succeed(Workspace, makeWorkspace(Effect.succeed('/repo'))),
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

    const service = yield* ManifestService
    const error = yield* service.manifest.pipe(Effect.flip)

    expect(error._tag, description).toBe('ManifestInvalid')
    expect(error.message, description).toContain(MANIFEST_PATH)
  })

it.layer(TestLayer, { buildPerTest: true })('manifest service', (it) => {
  it.effect('reads and sorts the host names from config/manifest.json', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      yield* readManifest(harness)

      const service = yield* ManifestService
      const manifest = yield* service.manifest

      expect(manifest.hostNames).toEqual(['intel-nixos', 'm1-mac'])
      expect(harness.readPaths).toEqual([MANIFEST_PATH])
    }),
  )

  it.effect('reads the manifest only once per layer', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      yield* readManifest(harness)

      const service = yield* ManifestService
      const first = yield* service.manifest
      const second = yield* service.manifest

      expect(first.hostNames).toEqual(['intel-nixos', 'm1-mac'])
      expect(second).toBe(first)
      expect(harness.readPaths).toEqual([MANIFEST_PATH])
    }),
  )

  it.effect('reports malformed JSON as ManifestInvalid', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      readText(harness, 'not json')

      const service = yield* ManifestService
      const error = yield* service.manifest.pipe(Effect.flip)

      expectManifestInvalid(error)
      expect(error.message).toContain(MANIFEST_PATH)
    }),
  )

  it.effect('reports schema issues with manifest paths', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      yield* readManifest(harness, { ...validManifest, home: { timeZone: 'Mars/Olympus' } })

      const service = yield* ManifestService
      const error = yield* service.manifest.pipe(Effect.flip)

      expect(expectManifestInvalid(error).issues).toEqual([
        {
          code: 'manifest-invalid',
          path: `${MANIFEST_PATH}#home.timeZone`,
          message: 'expected an IANA time zone',
        },
      ])
    }),
  )

  it.effect('rejects a non-IANA time zone', () =>
    expectSchemaInvalid(
      { ...validManifest, home: { timeZone: 'Mars/Olympus' } },
      'a non-IANA time zone',
    ),
  )

  it.effect('rejects an uppercase domain', () =>
    expectSchemaInvalid(
      {
        ...validManifest,
        static: { network: { domain: 'Example.Com' }, smtp: validManifest.static.smtp },
      },
      'an uppercase domain',
    ),
  )

  it.effect('rejects a single-label domain', () =>
    expectSchemaInvalid(
      {
        ...validManifest,
        static: { network: { domain: 'localhost' }, smtp: validManifest.static.smtp },
      },
      'a single-label domain',
    ),
  )

  it.effect('rejects a domain label with an underscore', () =>
    expectSchemaInvalid(
      {
        ...validManifest,
        static: { network: { domain: 'example_com.test' }, smtp: validManifest.static.smtp },
      },
      'a domain label with an underscore',
    ),
  )

  it.effect('rejects a blank SMTP host', () =>
    expectSchemaInvalid(
      {
        ...validManifest,
        static: {
          network: validManifest.static.network,
          smtp: { ...validManifest.static.smtp, host: '   ' },
        },
      },
      'a blank SMTP host',
    ),
  )

  it.effect('rejects an out-of-range SMTP port', () =>
    expectSchemaInvalid(
      {
        ...validManifest,
        static: {
          ...validManifest.static,
          smtp: { ...validManifest.static.smtp, starttlsPort: 70_000 },
        },
      },
      'an out-of-range SMTP port',
    ),
  )

  it.effect('rejects an unsupported host system', () =>
    expectSchemaInvalid(
      {
        ...validManifest,
        hosts: { 'intel-nixos': { system: 'mips-linux', user: { person: 'alice' } } },
      },
      'an unsupported host system',
    ),
  )

  it.effect('rejects an excess property', () =>
    expectSchemaInvalid({ ...validManifest, extra: true }, 'an excess property'),
  )

  it.effect('reports empty hosts and users', () => {
    const manifest: ManifestData = {
      ...validManifest,
      hosts: {},
      users: {},
    }

    return Effect.gen(function* () {
      const harness = yield* Harness
      yield* readManifest(harness, manifest)

      const service = yield* ManifestService
      const model = yield* service.manifest
      const issues = yield* service.validate(model)

      expect(issues).toEqual([
        {
          code: 'manifest-invalid',
          path: `${MANIFEST_PATH}#hosts`,
          message: 'defines no hosts, so no configuration can be rendered',
        },
        {
          code: 'manifest-invalid',
          path: `${MANIFEST_PATH}#users`,
          message: 'defines no users, so no host can resolve its user',
        },
      ])
    })
  })

  it.effect('reports only the missing users registry when hosts are defined', () => {
    const manifest: ManifestData = {
      ...validManifest,
      users: {},
    }

    return Effect.gen(function* () {
      const harness = yield* Harness
      yield* readManifest(harness, manifest)

      const service = yield* ManifestService
      const model = yield* service.manifest
      const issues = yield* service.validate(model)

      expect(issues).toEqual([
        {
          code: 'manifest-invalid',
          path: `${MANIFEST_PATH}#users`,
          message: 'defines no users, so no host can resolve its user',
        },
      ])
      expect(
        Array.some(issues, (issue) =>
          String.startsWith(`${MANIFEST_PATH}#hosts.`)(issue.path ?? ''),
        ),
      ).toBe(false)
    })
  })

  it.effect('reports unresolved user.person references', () => {
    const manifest: ManifestData = {
      ...validManifest,
      hosts: { 'intel-nixos': { system: 'x86_64-linux', user: { person: 'nobody' } } },
    }

    return Effect.gen(function* () {
      const harness = yield* Harness
      yield* readManifest(harness, manifest)

      const service = yield* ManifestService
      const model = yield* service.manifest
      const issues = yield* service.validate(model)

      expect(issues).toEqual([
        {
          code: 'manifest-invalid',
          path: `${MANIFEST_PATH}#hosts.intel-nixos.user.person`,
          message: "'nobody' is not defined in users",
        },
      ])
    })
  })

  it.effect('reports unresolved authorizedUsers references', () => {
    const manifest: ManifestData = {
      ...validManifest,
      hosts: { 'intel-nixos': { system: 'x86_64-linux', user: { person: 'alice' } } },
      users: {
        alice: {
          email: 'alice@example.com',
          sshPublicKey:
            'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com',
          authorizedUsers: ['nobody'],
        },
      },
    }

    return Effect.gen(function* () {
      const harness = yield* Harness
      yield* readManifest(harness, manifest)

      const service = yield* ManifestService
      const model = yield* service.manifest
      const issues = yield* service.validate(model)

      expect(issues).toEqual([
        {
          code: 'manifest-invalid',
          path: `${MANIFEST_PATH}#users.alice.authorizedUsers[0]`,
          message: "'nobody' is not defined in users",
        },
      ])
    })
  })

  it.effect('accepts authorizedUsers that reference a defined user', () => {
    const manifest: ManifestData = {
      ...validManifest,
      hosts: { 'intel-nixos': { system: 'x86_64-linux', user: { person: 'alice' } } },
      users: {
        alice: {
          email: 'alice@example.com',
          sshPublicKey:
            'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com',
          authorizedUsers: ['alice'],
        },
        alice: {
          email: 'alice@example.com',
          sshPublicKey:
            'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com',
          authorizedUsers: [],
        },
      },
    }

    return Effect.gen(function* () {
      const harness = yield* Harness
      yield* readManifest(harness, manifest)

      const service = yield* ManifestService
      const model = yield* service.manifest
      const issues = yield* service.validate(model)

      expect(issues).toEqual([])
    })
  })

  it.effect('reports an unreadable manifest as ManifestUnreadable', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      readUnreadable(harness)

      const service = yield* ManifestService
      const error = yield* service.manifest.pipe(Effect.flip)

      expect(error._tag).toBe('ManifestUnreadable')
      expect(error.message).toContain('Failed to read the manifest')
    }),
  )
})

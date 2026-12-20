import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Record from 'effect/Record'
import * as Schema from 'effect/Schema'

import type { Host } from '#/models/host.ts'
import { Manifest } from '#/models/manifest.ts'
import type { ManifestData } from '#/models/manifest.ts'
import { CommandRunError, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { ManifestInvalid, ManifestService } from '#/services/manifest.ts'
import {
  NixLive,
  NixManifestError,
  NixPrepareError,
  NixService,
  SopsDiscoveryError,
} from '#/services/nix.ts'
import { WorkspaceNotFound, WorkspaceService } from '#/services/workspace.ts'
import {
  darwinHost,
  makeManifest,
  makeRunnerRun,
  makeWorkspace,
  nixosHost,
  validManifest,
} from '#/test-support.ts'
import type { RunnerCall } from '#/test-support.ts'

const TestFileSystemLayer = Layer.mergeAll(NodeFileSystem.layer, Path.layer)

const flakeNix = '{ outputs = _: {}; }\n'
const flakeLock = '{ "nodes": {}, "root": "root", "version": 7 }\n'

const toJson = (value: unknown): string =>
  // Test payloads are plain objects, so synchronous JSON encoding cannot fail.
  // oxlint-disable-next-line effecttsgo/schema-sync
  Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))(value)

const deploymentFixture = {
  'nix/flake.nix': flakeNix,
  'nix/flake.lock': flakeLock,
  'nix/lib.nix': '{ }\n',
  'nix/common/test.nix': '{ }\n',
  'config/manifest.yaml': 'home: { timeZone: UTC }\n',
  'config/hosts/example/default.nix': '{ }\n',
  'config/hosts/example/host.json': '{ }\n',
  'config/homes/alice@example.json': '{ }\n',
}

const provideNix =
  (
    root: Effect.Effect<string, WorkspaceNotFound>,
    runner: CommandRunnerApi = makeRunnerRun(() => Effect.die('unused')),
    manifest = makeManifest(),
  ) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    program.pipe(
      // This test layer has no scoped resources, so building it per test is safe.
      // oxlint-disable-next-line effecttsgo/strict-effect-provide
      Effect.provide(
        NixLive.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(WorkspaceService, makeWorkspace(root)),
              Layer.succeed(CommandRunner, runner),
              Layer.succeed(ManifestService, manifest),
            ),
          ),
        ),
      ),
    )

const writeFixture = (
  root: string,
  files: Readonly<Record<string, string>>,
): Effect.Effect<void, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    for (const [relative, content] of Record.toEntries(files)) {
      const file = path.join(root, relative)
      yield* fileSystem.makeDirectory(path.dirname(file), { recursive: true }).pipe(Effect.orDie)
      yield* fileSystem.writeFileString(file, content).pipe(Effect.orDie)
    }
  })

const withFixture =
  (files: Readonly<Record<string, string>>) =>
  <A, E, R>(program: (root: string) => Effect.Effect<A, E, R>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem
        const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: 'ordo-nix-test-' })
        yield* writeFixture(root, files)

        return yield* program(root)
      }),
    ).pipe(
      // NodeFileSystem has no scoped resources, so building it per test is safe.
      // oxlint-disable-next-line effecttsgo/strict-effect-provide
      Effect.provide(TestFileSystemLayer),
    )

const prepareTree = (root: string) =>
  Effect.gen(function* () {
    const nix = yield* NixService
    return yield* nix.prepare
  }).pipe(provideNix(Effect.succeed(root)))

const discover = (host: Host, calls: RunnerCall[], stdout: string, exitCode = 0, stderr = '') =>
  Effect.gen(function* () {
    const nix = yield* NixService
    return yield* nix.getSopsSecrets(host)
  }).pipe(
    provideNix(
      Effect.succeed('/repo'),
      makeRunnerRun((command, args, options) =>
        Effect.sync(() => {
          calls.push({ command, args, options })
          return { exitCode, stdout, stderr }
        }),
      ),
    ),
    // NodeFileSystem has no scoped resources, so building it per test is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(TestFileSystemLayer),
  )

const loadHost = (data = validManifest, hostName = 'intel-nixos') =>
  Effect.gen(function* () {
    const manifest = yield* Manifest.fromUnknown(data)
    return Option.getOrThrow(manifest.resolveHost(hostName))
  })

const sopsExpression = (accountName: string): string =>
  `c: let f = s: map (name: let v = s.\${name}; in { key = if v.key == null then name else v.key; file = toString v.sopsFile; }) (builtins.attrNames s); in { host = f c.sops.secrets; user = f c.home-manager.users."${accountName}".sops.secrets; }`

it.effect('prepares a flattened, self-contained flake root', () =>
  withFixture(deploymentFixture)((root) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const prepared = yield* prepareTree(root)
      const exists = (relative: string) => fileSystem.exists(path.join(prepared, relative))
      const layout = yield* Effect.all(
        [
          exists('flake.nix'),
          exists('flake.lock'),
          exists('lib.nix'),
          exists('common/test.nix'),
          exists('config/manifest.yaml'),
          exists('config/hosts/example/default.nix'),
          exists('config/hosts/example/host.json'),
          exists('config/homes/alice@example.json'),
          exists('nix'),
        ],
        { concurrency: 1 },
      )
      const [preparedFlakeNix, preparedFlakeLock] = yield* Effect.all(
        [
          fileSystem.readFileString(path.join(prepared, 'flake.nix')),
          fileSystem.readFileString(path.join(prepared, 'flake.lock')),
        ],
        { concurrency: 1 },
      )

      expect(prepared).toContain('ordo-nix-')
      expect(layout).toEqual([true, true, true, true, true, true, true, true, false])
      expect(preparedFlakeNix).toBe(flakeNix)
      expect(preparedFlakeLock).toBe(flakeLock)
    }),
  ),
)

it.effect('removes the prepared tree when its scope closes', () =>
  withFixture(deploymentFixture)((root) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const prepared = yield* Effect.scoped(prepareTree(root))
      const remaining = yield* fileSystem.exists(prepared)

      expect(remaining).toBe(false)
    }),
  ),
)

it.effect('reports a missing deployment flake lock', () =>
  withFixture({
    'nix/flake.nix': flakeNix,
    'config/manifest.yaml': '{}\n',
  })((root) =>
    Effect.gen(function* () {
      const error = yield* prepareTree(root).pipe(Effect.flip)

      expect(error).toBeInstanceOf(NixPrepareError)
      expect(error.message).toContain('The Nix deployment tree could not be prepared')
      expect(error.message).toContain('flake.lock')
    }),
  ),
)

it.effect('reports a failed copy', () =>
  withFixture({
    'nix/flake.nix': flakeNix,
    'nix/flake.lock': flakeLock,
  })((root) =>
    Effect.gen(function* () {
      const error = yield* prepareTree(root).pipe(Effect.flip)

      expect(error).toBeInstanceOf(NixPrepareError)
      expect(error.message).toContain('The Nix deployment tree could not be prepared')
    }),
  ),
)

it.effect('reports a workspace resolution failure', () => {
  const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })

  return Effect.gen(function* () {
    const nix = yield* NixService
    const error = yield* Effect.scoped(nix.prepare.pipe(Effect.flip))

    expect(error).toBeInstanceOf(NixPrepareError)
    expect(error.message).toContain('The Nix deployment tree could not be prepared')
    expect(error.message).toContain('boom')
  }).pipe(
    provideNix(Effect.fail(failure)),
    // NodeFileSystem has no scoped resources, so building it per test is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(TestFileSystemLayer),
  )
})

it.effect('generates the manifest metadata and the host and home modules', () =>
  withFixture({
    'config/manifest.yaml': 'home: { timeZone: UTC }\n',
    'config/nix.json': '{}\n',
  })((root) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const nix = yield* NixService
      const file = yield* nix.generateManifest
      yield* nix.generateManifest
      const read = (relative: string) =>
        fileSystem.readFileString(path.join(root, 'config', relative))
      const parse = (text: string) => JSON.parse(text)

      const nixJson = parse(yield* read('nix.json'))
      const nixosHostJson = parse(yield* read('hosts/intel-nixos/host.json'))
      const darwinHost = parse(yield* read('hosts/m1-mac/host.json'))
      const home = parse(yield* read('homes/alice@intel-nixos.json'))

      expect(file).toBe(path.join(root, 'config/nix.json'))
      expect(Object.keys(nixJson)).toEqual(['home', 'static', 'hosts'])
      expect(nixJson.home).toEqual({ timeZone: 'UTC' })
      expect(nixJson.home).not.toHaveProperty('admins')
      expect(nixJson.hosts['intel-nixos']).toEqual({
        name: 'intel-nixos',
        system: 'x86_64-linux',
        fqdn: 'intel-nixos.host.example.com',
        mailFrom: 'intel-nixos.host@example.com',
        user: {
          person: 'alice',
          name: 'alice',
          email: 'alice@example.com',
          sshPublicKey:
            'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com',
          authorizedSshKeys: [
            'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com',
          ],
        },
      })
      expect(nixJson.hosts['intel-nixos'].user).not.toHaveProperty('ageRecipient')
      expect(nixJson).not.toHaveProperty('nixosConfigurations')
      expect(nixJson).not.toHaveProperty('darwinConfigurations')
      expect(nixJson).not.toHaveProperty('users')
      expect(nixosHostJson).toEqual({
        custom: {
          msmtp: { enable: true },
          openssh: { enable: true },
          postgresql: { enable: false },
          restic: { enable: false, repository: null, requiresMountsFor: [] },
          smartd: { enable: true },
          tailscale: { enable: true, advertiseExitNode: true },
          traefik: { enable: false },
          vaultwarden: { enable: false },
        },
      })
      expect(darwinHost).toEqual({
        custom: {
          openssh: { enable: true },
          tailscale: { enable: true, advertiseExitNode: true },
          traefik: { enable: false },
        },
      })
      expect(home).toEqual({ custom: { nix: { injectAccessTokens: true } } })
    }).pipe(provideNix(Effect.succeed(root))),
  ),
)

it.effect('passes restic configuration through the NixOS host module', () => {
  const nixos = nixosHost('alice')
  const data: ManifestData = {
    ...validManifest,
    hosts: {
      ...validManifest.hosts,
      'intel-nixos': {
        ...nixos,
        nixHostConfigurations: {
          ...nixos.nixHostConfigurations,
          custom: {
            ...nixos.nixHostConfigurations.custom,
            restic: {
              enable: true,
              repository: '/data/restic',
              requiresMountsFor: ['/data'],
            },
          },
        },
      },
    },
  }

  return withFixture({
    'config/manifest.yaml': 'home: { timeZone: UTC }\n',
  })((root) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const nix = yield* NixService
      yield* nix.generateManifest
      const host = JSON.parse(
        yield* fileSystem.readFileString(path.join(root, 'config/hosts/intel-nixos/host.json')),
      )

      expect(host.custom.restic).toEqual({
        enable: true,
        repository: '/data/restic',
        requiresMountsFor: ['/data'],
      })
    }).pipe(provideNix(Effect.succeed(root), undefined, makeManifest(data))),
  )
})

it.effect('passes the traefik dynamic config through the host module', () => {
  const dynamicConfigOptions = {
    http: {
      routers: {
        hello: {
          rule: 'Host(`hello.example.com`)',
          service: 'hello',
          entrypoints: ['https'] as const,
        },
      },
      services: {
        hello: {
          loadbalancer: { servers: [{ url: 'http://127.0.0.1:8080' }] },
        },
      },
    },
  }

  const nixos = nixosHost('alice')
  const darwin = darwinHost('alice')
  const data: ManifestData = {
    ...validManifest,
    hosts: {
      'intel-nixos': {
        ...nixos,
        nixHostConfigurations: {
          ...nixos.nixHostConfigurations,
          custom: { ...nixos.nixHostConfigurations.custom, traefik: { enable: true } },
          services: { traefik: { dynamicConfigOptions } },
        },
      },
      'm1-mac': {
        ...darwin,
        nixHostConfigurations: {
          ...darwin.nixHostConfigurations,
          custom: { ...darwin.nixHostConfigurations.custom, traefik: { enable: true } },
          services: { traefik: { dynamicConfigOptions } },
        },
      },
    },
  }

  return withFixture({
    'config/manifest.yaml': 'home: { timeZone: UTC }\n',
  })((root) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const nix = yield* NixService
      yield* nix.generateManifest
      const read = (relative: string) =>
        fileSystem.readFileString(path.join(root, 'config', relative))

      const nixosHostJson = JSON.parse(yield* read('hosts/intel-nixos/host.json'))
      const darwinHost = JSON.parse(yield* read('hosts/m1-mac/host.json'))

      expect(nixosHostJson.custom.traefik).toEqual({ enable: true })
      expect(nixosHostJson.custom).not.toHaveProperty('traefik.dynamicConfigOptions')
      expect(nixosHostJson.services).toEqual({ traefik: { dynamicConfigOptions } })
      expect(darwinHost.custom.traefik).toEqual({ enable: true })
      expect(darwinHost.services).toEqual({ traefik: { dynamicConfigOptions } })
    }).pipe(provideNix(Effect.succeed(root), undefined, makeManifest(data))),
  )
})

it.effect('writes an empty traefik dynamic config when enabled without options', () => {
  const nixos = nixosHost('alice')
  const data: ManifestData = {
    ...validManifest,
    hosts: {
      ...validManifest.hosts,
      'intel-nixos': {
        ...nixos,
        nixHostConfigurations: {
          ...nixos.nixHostConfigurations,
          custom: { ...nixos.nixHostConfigurations.custom, traefik: { enable: true } },
        },
      },
    },
  }

  return withFixture({
    'config/manifest.yaml': 'home: { timeZone: UTC }\n',
  })((root) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const nix = yield* NixService
      yield* nix.generateManifest
      const host = JSON.parse(
        yield* fileSystem.readFileString(path.join(root, 'config/hosts/intel-nixos/host.json')),
      )

      expect(host.services).toEqual({ traefik: { dynamicConfigOptions: {} } })
    }).pipe(provideNix(Effect.succeed(root), undefined, makeManifest(data))),
  )
})

it.effect('expands default router entrypoints in the generated host module', () => {
  const nixos = nixosHost('alice')
  const data = {
    ...validManifest,
    hosts: {
      ...validManifest.hosts,
      'intel-nixos': {
        ...nixos,
        nixHostConfigurations: {
          ...nixos.nixHostConfigurations,
          custom: { ...nixos.nixHostConfigurations.custom, traefik: { enable: true } },
          services: {
            traefik: {
              dynamicConfigOptions: {
                http: {
                  routers: { hello: { rule: 'Host(`hello.example.com`)', service: 'hello' } },
                  services: {},
                },
              },
            },
          },
        },
      },
    },
  }

  return withFixture({
    'config/manifest.yaml': 'home: { timeZone: UTC }\n',
  })((root) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const nix = yield* NixService
      yield* nix.generateManifest
      const host = JSON.parse(
        yield* fileSystem.readFileString(path.join(root, 'config/hosts/intel-nixos/host.json')),
      )

      expect(host.services.traefik.dynamicConfigOptions).toEqual({
        http: {
          routers: {
            hello: { rule: 'Host(`hello.example.com`)', service: 'hello', entrypoints: ['https'] },
          },
          services: {},
        },
      })
    }).pipe(provideNix(Effect.succeed(root), undefined, makeManifest(data))),
  )
})

it.effect('passes the home custom surface through the home module', () => {
  const nixos = nixosHost('alice')
  const data: ManifestData = {
    ...validManifest,
    hosts: {
      'intel-nixos': {
        ...nixos,
        user: {
          ...nixos.user,
          nixHomeConfigurations: { custom: { nix: { injectAccessTokens: false } } },
        },
      },
      'm1-mac': darwinHost('alice'),
    },
  }

  return withFixture({
    'config/manifest.yaml': 'home: { timeZone: UTC }\n',
  })((root) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const nix = yield* NixService
      yield* nix.generateManifest
      const home = JSON.parse(
        yield* fileSystem.readFileString(path.join(root, 'config/homes/alice@intel-nixos.json')),
      )

      expect(home).toEqual({ custom: { nix: { injectAccessTokens: false } } })
    }).pipe(provideNix(Effect.succeed(root), undefined, makeManifest(data))),
  )
})

it.effect('wraps a manifest failure as NixManifestError', () => {
  const failure = ManifestInvalid.make({
    path: '/repo/config/manifest.yaml',
    reason: 'invalid',
  })
  const manifest = ManifestService.of({ resolveManifest: Effect.fail(failure) })

  return Effect.gen(function* () {
    const nix = yield* NixService
    const error = yield* nix.generateManifest.pipe(Effect.flip)

    expect(error).toBeInstanceOf(NixManifestError)
    expect(error.message).toContain('The Nix manifest could not be generated')
    expect(error.message).toContain('invalid')
  }).pipe(
    provideNix(Effect.succeed('/repo'), undefined, manifest),
    // NodeFileSystem has no scoped resources, so building it per test is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(TestFileSystemLayer),
  )
})

it.effect('evaluates both sops maps in one NixOS call', () => {
  const calls: RunnerCall[] = []

  return Effect.gen(function* () {
    const host = yield* loadHost()
    const secrets = yield* discover(host, calls, toJson({ host: [], user: [] }))

    expect(secrets).toEqual({ host: [], user: [] })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({
      command: 'nix',
      args: [
        'eval',
        '--json',
        '--no-write-lock-file',
        'path:/repo/nix#nixosConfigurations.intel-nixos.config',
        '--override-input',
        'configRoot',
        'path:/repo/config',
        '--apply',
        sopsExpression('alice'),
      ],
      options: { cwd: '/repo/nix', throwOnExitNonZero: true },
    })
  })
})

it.effect('evaluates Darwin with the resolved home-manager account', () => {
  const calls: RunnerCall[] = []

  return Effect.gen(function* () {
    const data = {
      ...validManifest,
      hosts: {
        'm1-mac': {
          ...darwinHost('alice'),
          user: {
            ...darwinHost('alice').user,
            name: 'alice-corp',
          },
        },
      },
    }
    const host = yield* loadHost(data, 'm1-mac')
    yield* discover(host, calls, toJson({ host: [], user: [] }))

    expect(calls[0]?.args[3]).toBe('path:/repo/nix#darwinConfigurations.m1-mac.config')
    expect(calls[0]?.args[8]).toBe(sopsExpression('alice-corp'))
  })
})

it.effect('quotes a Nix keyword as the home-manager account', () => {
  const calls: RunnerCall[] = []

  return Effect.gen(function* () {
    const data = {
      ...validManifest,
      hosts: {
        'm1-mac': {
          ...darwinHost('alice'),
          user: {
            ...darwinHost('alice').user,
            name: 'if',
          },
        },
      },
    }
    const host = yield* loadHost(data, 'm1-mac')
    yield* discover(host, calls, toJson({ host: [], user: [] }))

    expect(calls[0]?.args[8]).toBe(sopsExpression('if'))
    expect(calls[0]?.args[8]).toContain('users."if"')
  })
})

it.effect('parses, deduplicates, and sorts each group', () => {
  const calls: RunnerCall[] = []
  const stdout = toJson({
    host: [
      { key: 'b', file: '/repo/config/secrets/hosts/intel-nixos.yaml' },
      { key: 'a', file: '/repo/config/secrets/hosts/intel-nixos.yaml' },
      { key: 'b', file: '/nix/store/hash/secrets/hosts/intel-nixos.yaml' },
      { key: 'user-key', file: '/nix/store/hash/secrets/users/alice.yaml' },
    ],
    user: [
      { key: 'z', file: '/repo/config/secrets/users/alice.yaml' },
      { key: 'z', file: '/nix/store/hash/secrets/users/alice.yaml' },
    ],
  })

  return Effect.gen(function* () {
    const host = yield* loadHost()
    const secrets = yield* discover(host, calls, stdout)

    expect(secrets.host).toEqual([
      { locator: { kind: 'host', key: 'intel-nixos' }, secret: 'a', key: 'a' },
      { locator: { kind: 'host', key: 'intel-nixos' }, secret: 'b', key: 'b' },
      { locator: { kind: 'user', key: 'alice' }, secret: 'user-key', key: 'user-key' },
    ])
    expect(secrets.user).toEqual([
      { locator: { kind: 'user', key: 'alice' }, secret: 'z', key: 'z' },
    ])
  })
})

it.effect('propagates a non-zero nix exit', () => {
  const calls: RunnerCall[] = []

  return Effect.gen(function* () {
    const host = yield* loadHost()
    const error = yield* discover(host, calls, '', 2, 'error: attribute sops missing').pipe(
      Effect.flip,
    )

    expect(error._tag).toBe('SopsDiscoveryError')
    expect(error).toBeInstanceOf(SopsDiscoveryError)
    if (error._tag !== 'SopsDiscoveryError') return
    expect(error.host).toBe('intel-nixos')
    expect(error.cause).toMatchObject({ _tag: 'CommandExitNonZero', exitCode: 2 })
    expect(error.message).toContain("Failed to discover sops secrets for host 'intel-nixos'")
    expect(error.message).toContain('error: attribute sops missing')
  })
})

it.effect('wraps a workspace failure when discovering secrets', () => {
  const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })

  return Effect.gen(function* () {
    const host = yield* loadHost()
    const error = yield* Effect.gen(function* () {
      const nix = yield* NixService
      return yield* nix.getSopsSecrets(host)
    }).pipe(
      provideNix(Effect.fail(failure)),
      // NodeFileSystem has no scoped resources, so building it per test is safe.
      // oxlint-disable-next-line effecttsgo/strict-effect-provide
      Effect.provide(TestFileSystemLayer),
      Effect.flip,
    )

    expect(error._tag).toBe('SopsDiscoveryError')
    expect(error).toBeInstanceOf(SopsDiscoveryError)
    if (error._tag !== 'SopsDiscoveryError') return
    expect(error.cause).toBe(failure)
  })
})

it.effect('propagates a spawn failure', () => {
  const failure = CommandRunError.make({ command: 'nix eval', cause: new Error('boom') })

  return Effect.gen(function* () {
    const host = yield* loadHost()
    const error = yield* Effect.gen(function* () {
      const nix = yield* NixService
      return yield* nix.getSopsSecrets(host)
    }).pipe(
      provideNix(
        Effect.succeed('/repo'),
        makeRunnerRun(() => Effect.fail(failure)),
      ),
      // NodeFileSystem has no scoped resources, so building it per test is safe.
      // oxlint-disable-next-line effecttsgo/strict-effect-provide
      Effect.provide(TestFileSystemLayer),
      Effect.flip,
    )

    expect(error._tag).toBe('SopsDiscoveryError')
    expect(error).toBeInstanceOf(SopsDiscoveryError)
    if (error._tag !== 'SopsDiscoveryError') return
    expect(error.cause).toBe(failure)
  })
})

it.effect('dies on malformed nix output', () => {
  const calls: RunnerCall[] = []

  return Effect.gen(function* () {
    const host = yield* loadHost()
    const exit = yield* discover(host, calls, 'not json').pipe(Effect.exit)

    expect(Exit.hasDies(exit)).toBe(true)
  })
})

it.effect('dies on a sops file outside the secrets layout', () => {
  const calls: RunnerCall[] = []
  const stdout = toJson({ host: [{ key: 'x', file: '/etc/passwd' }], user: [] })

  return Effect.gen(function* () {
    const host = yield* loadHost()
    const exit = yield* discover(host, calls, stdout).pipe(Effect.exit)

    expect(Exit.hasDies(exit)).toBe(true)
    expect(String(exit)).toContain('/etc/passwd')
  })
})

it.effect('dies on a tofu sops file', () => {
  const calls: RunnerCall[] = []
  const stdout = toJson({
    host: [],
    user: [{ key: 'x', file: '/repo/config/secrets/tofu/staging.yaml' }],
  })

  return Effect.gen(function* () {
    const host = yield* loadHost()
    const exit = yield* discover(host, calls, stdout).pipe(Effect.exit)

    expect(Exit.hasDies(exit)).toBe(true)
    expect(String(exit)).toContain('staging.yaml')
  })
})

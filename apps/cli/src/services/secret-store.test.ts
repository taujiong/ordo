import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as PlatformError from 'effect/PlatformError'
import * as Schema from 'effect/Schema'
import * as Stream from 'effect/Stream'

import type { SecretLocator } from '#/blueprints/secret.ts'
import type { ManifestData } from '#/models/manifest.ts'
import { CommandRunError, CommandRunner } from '#/services/command-runner.ts'
import type {
  CommandRunnerApi,
  CommandRunOptions,
  CommandRunResult,
} from '#/services/command-runner.ts'
import { ManifestInvalid, ManifestService } from '#/services/manifest.ts'
import type { ManifestApi } from '#/services/manifest.ts'
import { SecretStore, SecretStoreLive } from '#/services/secret-store.ts'
import { WorkspaceNotFound, WorkspaceService } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'
import { makeManifest, makeRunnerRun, makeWorkspace, nixosHost, validManifest } from '#/test-support.ts'

const foundationLocator: SecretLocator = { kind: 'tofu', key: 'foundation' }
const TOFU_FILE = 'tofu/foundation.yaml'
const parseReason = 'expected a flat JSON object with string values'
const AGE_RECIPIENT_A = 'age1qyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqs3290gq'
const AGE_RECIPIENT_B = 'age1qgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpquuzgag'
const SSH_KEY =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com'

const sopsManifest = (): ManifestData => ({
  ...validManifest,
  home: { timeZone: 'UTC', admins: ['zoe', 'alice', 'zoe'] },
  hosts: {
    zeta: nixosHost('zoe'),
    alpha: {
      ...nixosHost('alice'),
      user: {
        ...nixosHost('alice').user,
        name: 'alice-corp',
        email: 'corp@example.com',
      },
    },
  },
  users: {
    zoe: {
      email: 'zoe@example.com',
      sshPublicKey: SSH_KEY,
      ageRecipient: AGE_RECIPIENT_B,
      authorizedUsers: [],
    },
    alice: {
      email: 'alice@example.com',
      sshPublicKey: SSH_KEY,
      ageRecipient: AGE_RECIPIENT_A,
      authorizedUsers: ['zoe'],
    },
  },
})

const nodeServices = Layer.mergeAll(NodeFileSystem.layer, Path.layer)

const provideNodeServices = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  program.pipe(
    // The Node platform layers have no scoped resources, so one test may build them.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(nodeServices),
  )

const provideStore =
  (options: {
    readonly runner: CommandRunnerApi
    readonly workspace?: WorkspaceApi
    readonly manifest?: ManifestApi
    readonly fileSystem?: Layer.Layer<FileSystem.FileSystem>
  }) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    program.pipe(
      // This test layer has no scoped resources, so building it per invocation is safe.
      // oxlint-disable-next-line effecttsgo/strict-effect-provide
      Effect.provide(
        SecretStoreLive.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(CommandRunner, options.runner),
              Layer.succeed(
                WorkspaceService,
                options.workspace ?? makeWorkspace(Effect.succeed('/repo')),
              ),
              Layer.succeed(ManifestService, options.manifest ?? makeManifest(sopsManifest())),
              options.fileSystem ?? FileSystem.layerNoop({}),
              Path.layer,
            ),
          ),
        ),
      ),
    )

const readSecret = (
  options: Parameters<typeof provideStore>[0],
  locator: SecretLocator = foundationLocator,
) =>
  Effect.gen(function* () {
    const store = yield* SecretStore
    return yield* store.read(locator)
  }).pipe(provideStore(options))

const writeSecret = (
  options: Parameters<typeof provideStore>[0],
  locator: SecretLocator,
  values: Readonly<Record<string, string>>,
) =>
  Effect.gen(function* () {
    const store = yield* SecretStore
    yield* store.write(locator, values)
  }).pipe(provideStore(options))

const existsInStore = (
  options: Parameters<typeof provideStore>[0],
  locator: SecretLocator,
) =>
  Effect.gen(function* () {
    const store = yield* SecretStore
    return yield* store.exists(locator)
  }).pipe(provideStore(options))

const recordingRunner = (
  calls: Array<{
    readonly command: string
    readonly args: ReadonlyArray<string>
    readonly options: CommandRunOptions | undefined
  }>,
  result: CommandRunResult,
) =>
  makeRunnerRun((command, args, options) =>
    Effect.sync(() => {
      calls.push({ command, args, options })
      return result
    }),
  )

const readStdin = (input: CommandRunOptions['stdin']): Effect.Effect<string> =>
  input === undefined
    ? Effect.succeed('')
    : typeof input === 'string'
      ? Effect.succeed(input)
      : Stream.mkString(Stream.decodeText(input as Stream.Stream<Uint8Array>))

interface Simulation {
  readonly store: Map<string, Record<string, string>>
  readonly calls: Array<{
    readonly command: string
    readonly args: ReadonlyArray<string>
    readonly stdin: string
    readonly throwOnExitNonZero: boolean | undefined
  }>
  readonly decrypts: string[]
  readonly encrypts: string[]
}

const makeSimulation = (
  initial: Readonly<Record<string, Readonly<Record<string, string>>>> = {},
): Simulation => ({
  store: new Map(
    Object.entries(initial).map(([location, values]) => [location, { ...values }]),
  ),
  calls: [],
  decrypts: [],
  encrypts: [],
})

const sopsRunner = (
  simulation: Simulation,
  options: {
    readonly applyWrites?: boolean | undefined
    readonly encryptResult?: (target: string) => CommandRunResult
    readonly decryptResult?: (target: string) => CommandRunResult
  } = {},
) =>
  makeRunnerRun((command, args, runOptions) =>
    Effect.gen(function* () {
      const stdin = yield* readStdin(runOptions?.stdin)
      const target = args[args.length - 1] ?? ''
      simulation.calls.push({
        command,
        args,
        stdin,
        throwOnExitNonZero: runOptions?.throwOnExitNonZero,
      })

      if (args.includes('decrypt')) {
        simulation.decrypts.push(target)
        return (
          options.decryptResult?.(target) ?? {
            exitCode: 0,
            stdout: JSON.stringify(simulation.store.get(target) ?? {}),
            stderr: '',
          }
        )
      }

      simulation.encrypts.push(target)
      const result = options.encryptResult?.(target) ?? {
        exitCode: 0,
        stdout: `CIPHERTEXT:${target}`,
        stderr: '',
      }

      if (result.exitCode === 0 && options.applyWrites !== false) {
        const values = yield* Schema.decodeEffect(
          Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
        )(stdin).pipe(Effect.orDie)
        simulation.store.set(target, values)
      }

      return result
    }),
  )

interface StoreWorkspace {
  readonly root: string
  readonly fs: FileSystem.FileSystem
  readonly path: Path.Path
}

const withStoreWorkspace = <A, E, R>(
  use: (workspace: StoreWorkspace) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R | FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    return yield* Effect.acquireUseRelease(
      fileSystem.makeTempDirectory({ prefix: 'ordo-secret-store-test-' }).pipe(Effect.orDie),
      (root) => use({ root, fs: fileSystem, path }),
      (root) => fileSystem.remove(root, { recursive: true, force: true }).pipe(Effect.orDie),
    )
  })

const locationOf = (locator: SecretLocator): string =>
  locator.kind === 'host'
    ? `hosts/${locator.key}.yaml`
    : locator.kind === 'user'
      ? `users/${locator.key}.yaml`
      : `tofu/${locator.key}.yaml`

const targetFor = (workspace: StoreWorkspace, locator: SecretLocator) =>
  workspace.path.join(workspace.root, 'config/secrets', locationOf(locator))

const expectTarget = (
  workspace: StoreWorkspace,
  target: string,
  content: string,
) =>
  Effect.gen(function* () {
    const actualContent = yield* workspace.fs.readFileString(target)
    expect(actualContent).toBe(content)
    const info = yield* workspace.fs.stat(target).pipe(Effect.orDie)
    expect(info.mode & 0o777).toBe(0o600)
    const entries = yield* workspace.fs
      .readDirectory(workspace.path.dirname(target))
      .pipe(Effect.orDie)
    expect(entries).toEqual([workspace.path.basename(target)])
  }).pipe(Effect.orDie)

it.effect('maps each locator to its relative location', () =>
  Effect.gen(function* () {
    const store = yield* SecretStore
    const locations = yield* Effect.sync(() => [
      store.location({ kind: 'host', key: 'intel-nixos' }),
      store.location({ kind: 'user', key: 'alice' }),
      store.location({ kind: 'tofu', key: 'foundation' }),
    ])

    expect(locations).toEqual(['hosts/intel-nixos.yaml', 'users/alice.yaml', 'tofu/foundation.yaml'])
  }).pipe(
    provideStore({ runner: makeRunnerRun(() => Effect.die('sops must not run')) }),
  ),
)

for (const locator of [
  { kind: 'host', key: '../../escape' },
  { kind: 'user', key: '../../escape' },
] as const) {
  it.effect(`dies on a ${locator.kind} locator name that escapes config/secrets`, () => {
    const runner = makeRunnerRun(() => Effect.die('sops must not run'))

    return Effect.gen(function* () {
      const exit = yield* readSecret({ runner }, locator).pipe(Effect.exit)

      expect(Exit.hasDies(exit)).toBe(true)
      expect(String(exit)).toContain('../../escape')
    })
  })
}

it.effect('dies on a tofu locator stage outside TOFU_STAGES', () => {
  const runner = makeRunnerRun(() => Effect.die('sops must not run'))
  const locator = { kind: 'tofu', key: '../../escape' } as unknown as SecretLocator

  return Effect.gen(function* () {
    const exit = yield* readSecret({ runner }, locator).pipe(Effect.exit)

    expect(Exit.hasDies(exit)).toBe(true)
    expect(String(exit)).toContain('../../escape')
  })
})

it.effect('decrypts the resolved file without a config file', () => {
  const calls: Array<{
    readonly command: string
    readonly args: ReadonlyArray<string>
    readonly options: CommandRunOptions | undefined
  }> = []
  const runner = recordingRunner(calls, {
    exitCode: 0,
    stdout: '{"AWS_ACCESS_KEY_ID":"access-key","AWS_ENDPOINT_URL_S3":"https://example"}',
    stderr: '',
  })

  return Effect.gen(function* () {
    const secrets = yield* readSecret({ runner })

    expect(secrets).toEqual({
      AWS_ACCESS_KEY_ID: 'access-key',
      AWS_ENDPOINT_URL_S3: 'https://example',
    })
    expect(calls).toEqual([
      {
        command: 'sops',
        args: [
          '--config',
          '/dev/null',
          'decrypt',
          '--output-type',
          'json',
          '/repo/config/secrets/tofu/foundation.yaml',
        ],
        options: { throwOnExitNonZero: true },
      },
    ])
  })
})

it.effect('wraps a non-zero sops exit without leaking stdout', () => {
  const calls: Array<{
    readonly command: string
    readonly args: ReadonlyArray<string>
    readonly options: CommandRunOptions | undefined
  }> = []
  const runner = recordingRunner(calls, {
    exitCode: 2,
    stdout: '{"SECRET":"do-not-leak"}',
    stderr: 'age: no identity matched',
  })

  return Effect.gen(function* () {
    const error = yield* readSecret({ runner }).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.location).toBe(TOFU_FILE)
    expect(error.cause).toMatchObject({ _tag: 'CommandExitNonZero', exitCode: 2 })
    expect(error.message).toContain(`Failed to access the secrets at ${TOFU_FILE}`)
    expect(error.message).toContain('age: no identity matched')
    expect(error.message).not.toContain('do-not-leak')
  })
})

it.effect('omits an empty sops stderr from the error message', () => {
  const calls: Array<{
    readonly command: string
    readonly args: ReadonlyArray<string>
    readonly options: CommandRunOptions | undefined
  }> = []
  const runner = recordingRunner(calls, { exitCode: 1, stdout: '', stderr: '  ' })

  return Effect.gen(function* () {
    const error = yield* readSecret({ runner }).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.message).toContain('exited with code 1')
    expect(error.message.trimEnd().endsWith('exited with code 1')).toBe(true)
  })
})

for (const [name, stdout, leak] of [
  ['invalid JSON', 'not json {"SECRET":"do-not-leak"}', 'do-not-leak'],
  ['a JSON array', '[]', '[]'],
  ['a JSON null document', 'null', 'null'],
  ['non-string values', '{"OK":"yes","PORT":8080,"ENABLED":true}', '8080'],
] as const) {
  it.effect(`rejects ${name} without leaking the output`, () => {
    const calls: Array<{
      readonly command: string
      readonly args: ReadonlyArray<string>
      readonly options: CommandRunOptions | undefined
    }> = []
    const runner = recordingRunner(calls, { exitCode: 0, stdout, stderr: '' })

    return Effect.gen(function* () {
      const error = yield* readSecret({ runner }).pipe(Effect.flip)

      expect(error._tag).toBe('SecretParseError')
      if (error._tag !== 'SecretParseError') return
      expect(error.location).toBe(TOFU_FILE)
      expect(error.reason).toBe(parseReason)
      expect(error.message).not.toContain(leak)
    })
  })
}

it.effect('wraps a sops spawn failure', () => {
  const failure = CommandRunError.make({
    command: 'sops decrypt',
    cause: new Error('spawn failed'),
  })
  const runner = makeRunnerRun(() => Effect.fail(failure))

  return Effect.gen(function* () {
    const error = yield* readSecret({ runner }).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.location).toBe(TOFU_FILE)
    expect(error.cause).toBe(failure)
    expect(error.message).toContain('spawn failed')
  })
})

it.effect('wraps a workspace resolution failure', () => {
  const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })
  const workspace = Effect.fail(failure).pipe(makeWorkspace)
  const runner = makeRunnerRun(() => Effect.die('unused'))

  return Effect.gen(function* () {
    const error = yield* readSecret({ runner, workspace }).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.location).toBe(TOFU_FILE)
    expect(error.cause).toBe(failure)
    expect(error.message).toContain('Failed to resolve the workspace root')
  })
})

it.effect('reports whether a secret location exists', () =>
  Effect.gen(function* () {
    const fileSystem = FileSystem.makeNoop({
      exists: (file) => Effect.succeed(file.endsWith('foundation.yaml')),
    })

    expect(yield* existsInStore(
      { runner: makeRunnerRun(() => Effect.die('unused')), fileSystem: Layer.succeed(FileSystem.FileSystem, fileSystem) },
      foundationLocator,
    )).toBe(true)
    expect(yield* existsInStore(
      { runner: makeRunnerRun(() => Effect.die('unused')), fileSystem: Layer.succeed(FileSystem.FileSystem, fileSystem) },
      { kind: 'host', key: 'intel-nixos' },
    )).toBe(false)
  }),
)

it.effect('wraps a failed existence check', () => {
  const platformError = PlatformError.systemError({
    _tag: 'Unknown',
    module: 'FileSystem',
    method: 'exists',
    description: 'stat failed',
  })
  const fileSystem = FileSystem.makeNoop({
    exists: () => Effect.fail(platformError),
  })

  return Effect.gen(function* () {
    const error = yield* existsInStore(
      {
        runner: makeRunnerRun(() => Effect.die('unused')),
        fileSystem: Layer.succeed(FileSystem.FileSystem, fileSystem),
      },
      foundationLocator,
    ).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.location).toBe(TOFU_FILE)
    expect(error.cause).toBe(platformError)
  })
})

it.effect('creates a new file in place with one sorted encryption', () =>
  withStoreWorkspace((workspace) =>
    Effect.gen(function* () {
      const simulation = makeSimulation()
      const runner = sopsRunner(simulation)
      const target = targetFor(workspace, foundationLocator)
      const manifest = makeManifest(sopsManifest())

      yield* writeSecret(
        {
          runner,
          workspace: makeWorkspace(Effect.succeed(workspace.root)),
          manifest,
          fileSystem: Layer.succeed(FileSystem.FileSystem, workspace.fs),
        },
        foundationLocator,
        { smtp_password: 'two', github_authentication_only_token: 'one' },
      )

      expect(simulation.calls).toEqual([
        {
          command: 'sops',
          args: [
            '--config',
            '/dev/null',
            'encrypt',
            '--input-type',
            'json',
            '--output-type',
            'yaml',
            '--age',
            [AGE_RECIPIENT_B, AGE_RECIPIENT_A].join(','),
            '--filename-override',
            target,
          ],
          stdin: JSON.stringify({
            github_authentication_only_token: 'one',
            smtp_password: 'two',
          }),
          throwOnExitNonZero: true,
        },
      ])
      expect(simulation.encrypts).toEqual([target])
      yield* expectTarget(workspace, target, `CIPHERTEXT:${target}`)
    }),
  ).pipe(provideNodeServices),
)

it.effect('merges an existing file and rewrites it in place', () =>
  withStoreWorkspace((workspace) =>
    Effect.gen(function* () {
      const target = targetFor(workspace, foundationLocator)
      const simulation = makeSimulation({
        [target]: { keep: 'kept', smtp_password: '' },
      })
      const runner = sopsRunner(simulation)
      yield* workspace.fs
        .makeDirectory(workspace.path.dirname(target), { recursive: true })
        .pipe(Effect.orDie)
      yield* workspace.fs.writeFileString(target, 'AGE-CIPHERTEXT').pipe(Effect.orDie)

      yield* writeSecret(
        {
          runner,
          workspace: makeWorkspace(Effect.succeed(workspace.root)),
          fileSystem: Layer.succeed(FileSystem.FileSystem, workspace.fs),
        },
        foundationLocator,
        { smtp_password: 'hunter2', github_authentication_only_token: 'gh-token' },
      )

      expect(simulation.calls.map((call) => call.args)).toEqual([
        [
          '--config',
          '/dev/null',
          'decrypt',
          '--output-type',
          'json',
          target,
        ],
        [
          '--config',
          '/dev/null',
          'encrypt',
          '--input-type',
          'json',
          '--output-type',
          'yaml',
          '--age',
          [AGE_RECIPIENT_B, AGE_RECIPIENT_A].join(','),
          '--filename-override',
          target,
        ],
      ])
      expect(simulation.calls.map((call) => call.throwOnExitNonZero)).toEqual([true, true])
      expect(simulation.calls[1]?.stdin).toBe(
        JSON.stringify({
          github_authentication_only_token: 'gh-token',
          keep: 'kept',
          smtp_password: 'hunter2',
        }),
      )
      yield* expectTarget(workspace, target, `CIPHERTEXT:${target}`)
    }),
  ).pipe(provideNodeServices),
)

for (const [name, locator, expectedAge] of [
  ['a host from its resolved user', { kind: 'host', key: 'alpha' }, AGE_RECIPIENT_A],
  ['another host from its resolved user', { kind: 'host', key: 'zeta' }, AGE_RECIPIENT_B],
  ['a user from the user registry', { kind: 'user', key: 'alice' }, AGE_RECIPIENT_A],
  ['another user from the user registry', { kind: 'user', key: 'zoe' }, AGE_RECIPIENT_B],
] as const) {
  it.effect(`uses the manifest recipient for ${name}`, () =>
    withStoreWorkspace((workspace) =>
      Effect.gen(function* () {
        const simulation = makeSimulation()
        const runner = sopsRunner(simulation)
        const manifest = makeManifest(sopsManifest())

        yield* writeSecret(
          {
            runner,
            workspace: makeWorkspace(Effect.succeed(workspace.root)),
            manifest,
            fileSystem: Layer.succeed(FileSystem.FileSystem, workspace.fs),
          },
          locator,
          { smtp_password: 'value' },
        )

        const encrypt = simulation.calls.find((call) => call.args.includes('encrypt'))
        expect(encrypt?.args).toContain(expectedAge)
      }),
    ).pipe(provideNodeServices),
  )
}

it.effect('reports a failed encryption and keeps the existing file', () =>
  withStoreWorkspace((workspace) =>
    Effect.gen(function* () {
      const target = targetFor(workspace, foundationLocator)
      const simulation = makeSimulation({ [target]: { smtp_password: 'old' } })
      const runner = sopsRunner(simulation, {
        encryptResult: () => ({
          exitCode: 7,
          stdout: '',
          stderr: 'sops could not encrypt the values',
        }),
      })
      yield* workspace.fs
        .makeDirectory(workspace.path.dirname(target), { recursive: true })
        .pipe(Effect.orDie)
      yield* workspace.fs.writeFileString(target, 'AGE-CIPHERTEXT').pipe(Effect.orDie)
      yield* workspace.fs.chmod(target, 0o600).pipe(Effect.orDie)

      const error = yield* writeSecret(
        {
          runner,
          workspace: makeWorkspace(Effect.succeed(workspace.root)),
          fileSystem: Layer.succeed(FileSystem.FileSystem, workspace.fs),
        },
        foundationLocator,
        { github_authentication_only_token: 'super-secret' },
      ).pipe(Effect.flip)

      expect(error._tag).toBe('SecretAccessError')
      if (error._tag !== 'SecretAccessError') return
      expect(error.location).toBe(TOFU_FILE)
      expect(error.cause).toMatchObject({ _tag: 'CommandExitNonZero', exitCode: 7 })
      expect(error.message).toContain(workspace.path.join('config', 'secrets', TOFU_FILE))
      expect(error.message).toContain('exited with code 7')
      expect(error.message).not.toContain('super-secret')
      yield* expectTarget(workspace, target, 'AGE-CIPHERTEXT')
    }),
  ).pipe(provideNodeServices),
)

it.effect('reports a failed creation without leaking the value or creating files', () =>
  withStoreWorkspace((workspace) =>
    Effect.gen(function* () {
      const target = targetFor(workspace, foundationLocator)
      const simulation = makeSimulation()
      const runner = sopsRunner(simulation, {
        encryptResult: () => ({
          exitCode: 3,
          stdout: '',
          stderr: 'sops could not encrypt the values',
        }),
      })

      const error = yield* writeSecret(
        {
          runner,
          workspace: makeWorkspace(Effect.succeed(workspace.root)),
          fileSystem: Layer.succeed(FileSystem.FileSystem, workspace.fs),
        },
        foundationLocator,
        { smtp_password: 'super-secret' },
      ).pipe(Effect.flip)

      expect(error._tag).toBe('SecretAccessError')
      if (error._tag !== 'SecretAccessError') return
      expect(error.cause).toMatchObject({ _tag: 'CommandExitNonZero', exitCode: 3 })
      expect(error.message).toContain('sops could not encrypt the values')
      expect(error.message).not.toContain('super-secret')
      const targetExists = yield* workspace.fs.exists(target)
      const directoryExists = yield* workspace.fs.exists(workspace.path.dirname(target))
      expect(targetExists).toBe(false)
      expect(directoryExists).toBe(false)
    }),
  ).pipe(provideNodeServices),
)

it.effect('wraps a workspace failure before writing', () => {
  const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })
  const workspace = Effect.fail(failure).pipe(makeWorkspace)
  const runner = makeRunnerRun(() => Effect.die('sops must not run'))

  return Effect.gen(function* () {
    const error = yield* writeSecret(
      { runner, workspace },
      foundationLocator,
      { smtp_password: 'value' },
    ).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.location).toBe(TOFU_FILE)
    expect(error.cause).toBe(failure)
  })
})

it.effect('wraps a manifest failure before writing', () => {
  const failure = ManifestInvalid.make({
    path: '/repo/config/manifest.yaml',
    reason: 'invalid',
  })
  const manifest = ManifestService.of({ resolveManifest: Effect.fail(failure) })
  const runner = makeRunnerRun(() => Effect.die('sops must not run'))

  return Effect.gen(function* () {
    const error = yield* writeSecret(
      { runner, manifest },
      foundationLocator,
      { smtp_password: 'value' },
    ).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.location).toBe(TOFU_FILE)
    expect(error.cause).toBe(failure)
  })
})

it.effect('wraps filesystem write failures', () =>
  withStoreWorkspace((workspace) =>
    Effect.gen(function* () {
      const simulation = makeSimulation()
      const runner = sopsRunner(simulation)
      const platformError = PlatformError.systemError({
        _tag: 'PermissionDenied',
        module: 'FileSystem',
        method: 'writeFile',
        description: 'permission denied',
      })
      const failingFileSystem = FileSystem.makeNoop({
        exists: () => Effect.succeed(false),
        makeDirectory: () => Effect.void,
        writeFile: () => Effect.fail(platformError),
        chmod: () => Effect.void,
      })

      const error = yield* writeSecret(
        {
          runner,
          workspace: makeWorkspace(Effect.succeed(workspace.root)),
          fileSystem: Layer.succeed(FileSystem.FileSystem, failingFileSystem),
        },
        foundationLocator,
        { smtp_password: 'value' },
      ).pipe(Effect.flip)

      expect(error._tag).toBe('SecretAccessError')
      if (error._tag !== 'SecretAccessError') return
      expect(error.location).toBe(TOFU_FILE)
      expect(error.cause).toBe(platformError)
    }),
  ).pipe(provideNodeServices),
)

it.effect('wraps filesystem chmod failures', () =>
  withStoreWorkspace((workspace) =>
    Effect.gen(function* () {
      const simulation = makeSimulation()
      const runner = sopsRunner(simulation)
      const platformError = PlatformError.systemError({
        _tag: 'PermissionDenied',
        module: 'FileSystem',
        method: 'chmod',
        description: 'chmod denied',
      })
      const target = targetFor(workspace, foundationLocator)
      const failingFileSystem = FileSystem.makeNoop({
        exists: (file) => Effect.succeed(file === target),
        writeFile: () => Effect.void,
        chmod: () => Effect.fail(platformError),
      })

      const error = yield* writeSecret(
        {
          runner,
          workspace: makeWorkspace(Effect.succeed(workspace.root)),
          fileSystem: Layer.succeed(FileSystem.FileSystem, failingFileSystem),
        },
        foundationLocator,
        { smtp_password: 'value' },
      ).pipe(Effect.flip)

      expect(error._tag).toBe('SecretAccessError')
      if (error._tag !== 'SecretAccessError') return
      expect(error.cause).toBe(platformError)
    }),
  ).pipe(provideNodeServices),
)

it.effect('wraps existing file read failures during write', () =>
  withStoreWorkspace((workspace) =>
    Effect.gen(function* () {
      const target = targetFor(workspace, foundationLocator)
      const simulation = makeSimulation({ [target]: { smtp_password: 'old' } })
      const runner = sopsRunner(simulation, {
        decryptResult: () => ({
          exitCode: 2,
          stdout: '{"SECRET":"do-not-leak"}',
          stderr: 'age: no identity matched',
        }),
      })
      const existingFileSystem = FileSystem.makeNoop({
        exists: () => Effect.succeed(true),
      })

      const error = yield* writeSecret(
        {
          runner,
          workspace: makeWorkspace(Effect.succeed(workspace.root)),
          fileSystem: Layer.succeed(FileSystem.FileSystem, existingFileSystem),
        },
        foundationLocator,
        { smtp_password: 'value' },
      ).pipe(Effect.flip)

      expect(error._tag).toBe('SecretAccessError')
      if (error._tag !== 'SecretAccessError') return
      expect(error.cause).toMatchObject({ _tag: 'CommandExitNonZero', exitCode: 2 })
      expect(error.message).not.toContain('do-not-leak')
    }),
  ).pipe(provideNodeServices),
)

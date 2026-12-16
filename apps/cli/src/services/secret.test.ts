import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import { expect, it } from '@effect/vitest'
import * as Array from 'effect/Array'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'
import * as Stdio from 'effect/Stdio'
import * as Stream from 'effect/Stream'
import * as Terminal from 'effect/Terminal'

import type { SecretLocator } from '#/blueprints/secret.ts'
import type { TofuStage } from '#/blueprints/tofu.ts'
import type { Host } from '#/models/host.ts'
import { Manifest } from '#/models/manifest.ts'
import type { ManifestData } from '#/models/manifest.ts'
import type { User } from '#/models/user.ts'
import { CommandRunError, CommandRunner } from '#/services/command-runner.ts'
import type {
  CommandRunnerApi,
  CommandRunOptions,
  CommandRunResult,
} from '#/services/command-runner.ts'
import { ManifestInvalid, ManifestService } from '#/services/manifest.ts'
import type { ManifestApi } from '#/services/manifest.ts'
import { SecretConfigError, SecretLive, SecretService } from '#/services/secret.ts'
import type { SecretRequirement } from '#/services/secret.ts'
import { WorkspaceNotFound, WorkspaceService } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'
import {
  makeManifest,
  makeRunnerRun,
  makeWorkspace,
  nixosHost,
  scriptedTerminal,
  validManifest,
} from '#/test-support.ts'
import type { RunnerCall } from '#/test-support.ts'

const foundationLocator: SecretLocator = { kind: 'tofu', stage: 'foundation' }
const file = '/repo/config/secrets/tofu/foundation.yaml'
const config = '/repo/config/.sops.yaml'
const parseReason = 'expected a flat JSON object with string values'
const AGE_RECIPIENT_A = 'age1qyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqs3290gq'
const AGE_RECIPIENT_B = 'age1qgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpquuzgag'
const SSH_KEY =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com'

const unavailableTerminal = Terminal.make({
  columns: Effect.succeed(80),
  rows: Effect.succeed(24),
  size: Effect.die('unused'),
  readInput: Effect.die('unused'),
  readLine: Effect.die('unused'),
  display: () => Effect.void,
})

const provideSecret =
  (
    runner: CommandRunnerApi,
    workspace: WorkspaceApi,
    fs: Layer.Layer<FileSystem.FileSystem>,
    options: {
      readonly interactive?: boolean
      readonly terminal?: Terminal.Terminal
      readonly manifest?: ManifestApi
    } = {},
  ) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    program.pipe(
      // This test layer has no scoped resources, so building it per invocation is safe.
      // oxlint-disable-next-line effecttsgo/strict-effect-provide
      Effect.provide(
        SecretLive.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(CommandRunner, runner),
              Layer.succeed(WorkspaceService, workspace),
              Layer.succeed(ManifestService, options.manifest ?? makeManifest()),
              fs,
              Path.layer,
              Layer.succeed(Terminal.Terminal, options.terminal ?? unavailableTerminal),
              Stdio.layerTest({ stdinIsTerminal: Effect.succeed(options.interactive ?? false) }),
            ),
          ),
        ),
      ),
    )

const decrypt = (
  runner: CommandRunnerApi,
  workspace: WorkspaceApi = makeWorkspace(Effect.succeed('/repo')),
  locator: SecretLocator = foundationLocator,
) =>
  Effect.gen(function* () {
    const secretService = yield* SecretService
    return yield* secretService.decrypt(locator)
  }).pipe(provideSecret(runner, workspace, FileSystem.layerNoop({})))

const recordingRunner = (calls: RunnerCall[], result: CommandRunResult) =>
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

interface StdinCall {
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly stdin: string
  readonly throwOnExitNonZero: boolean | undefined
}

it.effect('decrypts the resolved file with the fixed workspace config', () => {
  const calls: RunnerCall[] = []
  const runner = recordingRunner(calls, {
    exitCode: 0,
    stdout: '{"AWS_ACCESS_KEY_ID":"access-key","AWS_ENDPOINT_URL_S3":"https://example"}',
    stderr: '',
  })

  return Effect.gen(function* () {
    const secrets = yield* decrypt(runner)

    expect(secrets).toEqual({
      AWS_ACCESS_KEY_ID: 'access-key',
      AWS_ENDPOINT_URL_S3: 'https://example',
    })
    expect(calls).toEqual([
      {
        command: 'sops',
        args: ['--config', config, 'decrypt', '--output-type', 'json', file],
        options: { throwOnExitNonZero: true },
      },
    ])
  })
})

it.effect('wraps a non-zero sops exit without leaking stdout', () => {
  const runner = recordingRunner([], {
    exitCode: 2,
    stdout: '{"SECRET":"do-not-leak"}',
    stderr: 'age: no identity matched',
  })

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.file).toBe(TOFU_FILE)
    expect(error.cause).toMatchObject({ _tag: 'CommandExitNonZero', exitCode: 2 })
    expect(error.message).toContain(`Failed to access the sops secrets in ${TOFU_FILE}`)
    expect(error.message).toContain('age: no identity matched')
    expect(error.message).not.toContain('do-not-leak')
  })
})

it.effect('omits an empty sops stderr from the error message', () => {
  const runner = recordingRunner([], { exitCode: 1, stdout: '', stderr: '  ' })

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.message).toContain('exited with code 1')
    expect(error.message.trimEnd().endsWith('exited with code 1')).toBe(true)
  })
})

it.effect('rejects invalid JSON without leaking the output', () => {
  const runner = recordingRunner([], {
    exitCode: 0,
    stdout: 'not json {"SECRET":"do-not-leak"}',
    stderr: '',
  })

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretParseError')
    if (error._tag !== 'SecretParseError') return
    expect(error.reason).toBe(parseReason)
    expect(error.message).not.toContain('do-not-leak')
    expect(error.message).not.toContain('not json')
  })
})

it.effect('rejects a JSON array', () => {
  const runner = recordingRunner([], { exitCode: 0, stdout: '[]', stderr: '' })

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretParseError')
    if (error._tag !== 'SecretParseError') return
    expect(error.reason).toBe(parseReason)
  })
})

it.effect('rejects a JSON null document', () => {
  const runner = recordingRunner([], { exitCode: 0, stdout: 'null', stderr: '' })

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretParseError')
    if (error._tag !== 'SecretParseError') return
    expect(error.reason).toBe(parseReason)
  })
})

it.effect('rejects non-string values without leaking them', () => {
  const runner = recordingRunner([], {
    exitCode: 0,
    stdout: '{"OK":"yes","PORT":8080,"ENABLED":true}',
    stderr: '',
  })

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretParseError')
    if (error._tag !== 'SecretParseError') return
    expect(error.reason).toBe(parseReason)
    expect(error.message).not.toContain('8080')
  })
})

it.effect('wraps a sops spawn failure', () => {
  const failure = CommandRunError.make({
    command: 'sops --config /repo/config/.sops.yaml decrypt',
    cause: new Error('spawn failed'),
  })
  const runner = makeRunnerRun(() => Effect.fail(failure))

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.file).toBe(TOFU_FILE)
    expect(error.cause).toBe(failure)
    expect(error.message).toContain('Failed to access the sops secrets')
    expect(error.message).toContain('spawn failed')
  })
})

it.effect('wraps a workspace resolution failure', () => {
  const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })
  const workspace = Effect.fail(failure).pipe(makeWorkspace)
  const runner = makeRunnerRun(() => Effect.die('unused'))

  return Effect.gen(function* () {
    const error = yield* decrypt(runner, workspace).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.file).toBe(TOFU_FILE)
    expect(error.cause).toBe(failure)
    expect(error.message).toContain('Failed to resolve the workspace root')
  })
})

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

const expectedSopsConfig = `keys:
  - &user_alice ${AGE_RECIPIENT_A}
  - &user_zoe ${AGE_RECIPIENT_B}
creation_rules:
  - path_regex: ^secrets/hosts/alpha.yaml$
    key_groups:
      - age:
          - *user_alice
  - path_regex: ^secrets/hosts/zeta.yaml$
    key_groups:
      - age:
          - *user_zoe
  - path_regex: ^secrets/tofu/.*\\.yaml$
    key_groups:
      - age:
          - *user_alice
          - *user_zoe
  - path_regex: ^secrets/users/alice.yaml$
    key_groups:
      - age:
          - *user_alice
  - path_regex: ^secrets/users/zoe.yaml$
    key_groups:
      - age:
          - *user_zoe
`

const generateSopsConfig = (
  manifest: ManifestApi = makeManifest(),
  workspace: WorkspaceApi = makeWorkspace(Effect.succeed('/repo')),
  fs: Layer.Layer<FileSystem.FileSystem> = FileSystem.layerNoop({}),
) =>
  Effect.gen(function* () {
    const secretService = yield* SecretService
    return yield* secretService.generateConfig
  }).pipe(
    provideSecret(
      makeRunnerRun(() => Effect.die('sops must not run')),
      workspace,
      fs,
      {
        manifest,
      },
    ),
  )

it.effect('generates config/.sops.yaml and returns its path', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: 'ordo-sops-test-' })
      yield* fileSystem.makeDirectory(path.join(root, 'config'), { recursive: true })

      const generated = yield* generateSopsConfig(
        makeManifest(sopsManifest()),
        makeWorkspace(Effect.succeed(root)),
        NodeFileSystem.layer,
      )

      expect(generated).toBe(path.join(root, 'config/.sops.yaml'))
      const text = yield* fileSystem.readFileString(generated)
      expect(text).toBe(expectedSopsConfig)
    }),
  ).pipe(provideNodeServices),
)

it.effect('wraps a manifest failure as SecretConfigError', () => {
  const failure = ManifestInvalid.make({
    path: '/repo/config/manifest.yaml',
    reason: 'invalid',
  })
  const manifest = ManifestService.of({ resolveManifest: Effect.fail(failure) })

  return Effect.gen(function* () {
    const error = yield* generateSopsConfig(manifest).pipe(Effect.flip)

    expect(error).toBeInstanceOf(SecretConfigError)
    if (error._tag !== 'SecretConfigError') return
    expect(error.cause).toBe(failure)
    expect(error.message).toContain('The sops configuration could not be generated')
    expect(error.message).toContain('invalid')
  })
})

it.effect('wraps a workspace failure as SecretConfigError', () => {
  const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })
  const workspace = Effect.fail(failure).pipe(makeWorkspace)

  return Effect.gen(function* () {
    const error = yield* generateSopsConfig(makeManifest(), workspace).pipe(Effect.flip)

    expect(error).toBeInstanceOf(SecretConfigError)
    if (error._tag !== 'SecretConfigError') return
    expect(error.cause).toBe(failure)
    expect(error.message).toContain('The sops configuration could not be generated')
  })
})

it.effect('wraps a write failure as SecretConfigError', () =>
  inTempWorkspace((root) =>
    Effect.gen(function* () {
      const error = yield* generateSopsConfig(
        makeManifest(sopsManifest()),
        makeWorkspace(Effect.succeed(root)),
        NodeFileSystem.layer,
      ).pipe(Effect.flip)

      expect(error).toBeInstanceOf(SecretConfigError)
      if (error._tag !== 'SecretConfigError') return
      expect(error.message).toContain('The sops configuration could not be generated')
      expect(error.message).toContain(root)
    }),
  ).pipe(provideNodeServices),
)

for (const locator of [
  { kind: 'host', name: '../../escape' },
  { kind: 'user', name: '../../escape' },
] as const) {
  it.effect(`dies on a ${locator.kind} locator name that escapes config/secrets`, () => {
    const runner = makeRunnerRun(() => Effect.die('sops must not run'))

    return Effect.gen(function* () {
      const exit = yield* decrypt(runner, makeWorkspace(Effect.succeed('/repo')), locator).pipe(
        Effect.exit,
      )

      expect(Exit.hasDies(exit)).toBe(true)
      expect(String(exit)).toContain('../../escape')
    })
  })
}

interface Simulation {
  readonly store: Map<string, Record<string, string>>
  readonly calls: StdinCall[]
  readonly decrypts: string[]
  readonly encrypts: string[]
}

const makeSimulation = (
  initial: Readonly<Record<string, Readonly<Record<string, string>>>> = {},
): Simulation => ({
  store: new Map(Object.entries(initial)),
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

const nodeServices = Layer.mergeAll(NodeFileSystem.layer, Path.layer)

const provideNodeServices = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  program.pipe(
    // The Node platform layers have no scoped resources, so one test may build them.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(nodeServices),
  )

/** Runs `use` against a fresh workspace root and removes the root afterwards. */
const inTempWorkspace = <A, E, R>(
  use: (root: string) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem
    return yield* Effect.acquireUseRelease(
      fileSystem.makeTempDirectory({ prefix: 'ordo-secret-test-' }).pipe(Effect.orDie),
      use,
      (root) => fileSystem.remove(root, { recursive: true, force: true }).pipe(Effect.orDie),
    )
  })

interface SecretWorkspace {
  readonly root: string
  readonly fs: FileSystem.FileSystem
  readonly path: Path.Path
  readonly directory: string
  readonly target: string
  readonly config: string
}

const withSecretWorkspace = <A, E, R>(
  use: (workspace: SecretWorkspace) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R | FileSystem.FileSystem | Path.Path> =>
  inTempWorkspace((root) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = path.join(root, 'config/secrets/tofu')
      const target = path.join(directory, 'foundation.yaml')
      const config = path.join(root, 'config/.sops.yaml')
      return yield* use({ root, fs: fileSystem, path, directory, target, config })
    }),
  )

const ensureValues = (
  runner: CommandRunnerApi,
  workspace: WorkspaceApi,
  locator: SecretLocator,
  keys: ReadonlyArray<string>,
  inputs: ReadonlyArray<string>,
  fs: Layer.Layer<FileSystem.FileSystem> = NodeFileSystem.layer,
) =>
  Effect.gen(function* () {
    const terminal = yield* scriptedTerminal(inputs)

    return yield* Effect.gen(function* () {
      const secretService = yield* SecretService
      yield* secretService.ensure(Array.map(keys, (key) => ({ locator, key })))
    }).pipe(provideSecret(runner, workspace, fs, { interactive: true, terminal }))
  })

const writeValues = (
  runner: CommandRunnerApi,
  root: string,
  locator: SecretLocator,
  keys: ReadonlyArray<string>,
  inputs: ReadonlyArray<string>,
  fs: Layer.Layer<FileSystem.FileSystem> = NodeFileSystem.layer,
) => ensureValues(runner, makeWorkspace(Effect.succeed(root)), locator, keys, inputs, fs)

/** Asserts the target content and that no temporary file or directory survives. */
const expectSecretState = (
  workspace: SecretWorkspace,
  content: string,
  entries: ReadonlyArray<string> = ['foundation.yaml'],
) =>
  Effect.gen(function* () {
    const actualContent = yield* workspace.fs.readFileString(workspace.target)
    const actualEntries = yield* workspace.fs.readDirectory(workspace.directory)
    expect(actualContent).toBe(content)
    expect(actualEntries).toEqual(entries)
  }).pipe(Effect.orDie)

it.effect('decrypts an existing file and re-encrypts the merged values', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const simulation = makeSimulation({
        [workspace.target]: { keep: 'kept', smtp_password: '' },
      })
      const runner = sopsRunner(simulation)
      const ciphertext = new TextEncoder().encode('AGE-CIPHERTEXT')
      yield* workspace.fs.makeDirectory(workspace.directory, { recursive: true }).pipe(Effect.orDie)
      yield* workspace.fs.writeFile(workspace.target, ciphertext).pipe(Effect.orDie)

      yield* writeValues(
        runner,
        workspace.root,
        foundationLocator,
        ['smtp_password', 'github_authentication_only_token'],
        ['hunter2', 'gh-token'],
      )

      expect(simulation.calls.map((call) => call.args)).toEqual([
        ['--config', workspace.config, 'decrypt', '--output-type', 'json', workspace.target],
        ['--config', workspace.config, 'decrypt', '--output-type', 'json', workspace.target],
        [
          '--config',
          workspace.config,
          'encrypt',
          '--input-type',
          'json',
          '--output-type',
          'yaml',
          '--filename-override',
          workspace.target,
        ],
        ['--config', workspace.config, 'decrypt', '--output-type', 'json', workspace.target],
      ])
      expect(simulation.calls.map((call) => call.throwOnExitNonZero)).toEqual([
        true,
        true,
        true,
        true,
      ])
      expect(simulation.calls[2]?.stdin).toBe(
        JSON.stringify({
          github_authentication_only_token: 'gh-token',
          keep: 'kept',
          smtp_password: 'hunter2',
        }),
      )

      yield* expectSecretState(workspace, `CIPHERTEXT:${workspace.target}`)
      const info = yield* workspace.fs.stat(workspace.target).pipe(Effect.orDie)
      expect(info.mode & 0o777).toBe(0o600)
    }),
  ).pipe(provideNodeServices),
)

it.effect('creates a missing file in one encryption without leftovers', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const simulation = makeSimulation()
      const runner = sopsRunner(simulation)

      yield* writeValues(runner, workspace.root, foundationLocator, ['smtp_password'], ['hunter2'])

      expect(simulation.calls).toEqual([
        {
          command: 'sops',
          args: [
            '--config',
            workspace.config,
            'encrypt',
            '--input-type',
            'json',
            '--output-type',
            'yaml',
            '--filename-override',
            workspace.target,
          ],
          stdin: JSON.stringify({ smtp_password: 'hunter2' }),
          throwOnExitNonZero: true,
        },
        {
          command: 'sops',
          args: [
            '--config',
            workspace.config,
            'decrypt',
            '--output-type',
            'json',
            workspace.target,
          ],
          stdin: '',
          throwOnExitNonZero: true,
        },
      ])
      yield* expectSecretState(workspace, `CIPHERTEXT:${workspace.target}`)
      const info = yield* workspace.fs.stat(workspace.target).pipe(Effect.orDie)
      expect(info.mode & 0o777).toBe(0o600)
    }),
  ).pipe(provideNodeServices),
)

it.effect('writes several values with one sorted encryption for a new file', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const simulation = makeSimulation()
      const runner = sopsRunner(simulation)

      yield* writeValues(
        runner,
        workspace.root,
        foundationLocator,
        ['smtp_password', 'github_authentication_only_token'],
        ['two', 'one'],
      )

      expect(simulation.encrypts).toEqual([workspace.target])
      expect(simulation.calls[0]?.stdin).toBe(
        JSON.stringify({ github_authentication_only_token: 'one', smtp_password: 'two' }),
      )
      yield* expectSecretState(workspace, `CIPHERTEXT:${workspace.target}`)
    }),
  ).pipe(provideNodeServices),
)

it.effect('does nothing when no keys are required', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const runner = makeRunnerRun(() => Effect.die('sops must not run'))

      yield* writeValues(runner, workspace.root, foundationLocator, [], [])

      const exists = yield* workspace.fs.exists(workspace.directory)
      expect(exists).toBe(false)
    }),
  ).pipe(provideNodeServices),
)

it.effect('reports a failed encryption and removes the temporary file', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const simulation = makeSimulation({ [workspace.target]: { smtp_password: 'old' } })
      const runner = sopsRunner(simulation, {
        encryptResult: () => ({
          exitCode: 7,
          stdout: '',
          stderr: 'sops could not encrypt the values',
        }),
      })
      yield* workspace.fs.makeDirectory(workspace.directory, { recursive: true }).pipe(Effect.orDie)
      yield* workspace.fs.writeFileString(workspace.target, 'AGE-CIPHERTEXT').pipe(Effect.orDie)

      const error = yield* writeValues(
        runner,
        workspace.root,
        foundationLocator,
        ['github_authentication_only_token'],
        ['super-secret'],
      ).pipe(Effect.flip)

      expect(error._tag).toBe('SecretAccessError')
      if (error._tag !== 'SecretAccessError') return
      expect(error.file).toBe(TOFU_FILE)
      expect(error.cause).toMatchObject({ _tag: 'CommandExitNonZero', exitCode: 7 })
      expect(error.message).toContain(workspace.target)
      expect(error.message).toContain('exited with code 7')
      expect(error.message).not.toContain('super-secret')
      yield* expectSecretState(workspace, 'AGE-CIPHERTEXT')
    }),
  ).pipe(provideNodeServices),
)

it.effect('reports a failed creation without leaking the value or leaving temp files', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const simulation = makeSimulation()
      const runner = sopsRunner(simulation, {
        encryptResult: () => ({
          exitCode: 3,
          stdout: '',
          stderr: 'no creation rule matched',
        }),
      })

      const error = yield* writeValues(
        runner,
        workspace.root,
        foundationLocator,
        ['smtp_password'],
        ['super-secret'],
      ).pipe(Effect.flip)

      expect(error._tag).toBe('SecretAccessError')
      if (error._tag !== 'SecretAccessError') return
      expect(error.cause).toMatchObject({ _tag: 'CommandExitNonZero', exitCode: 3 })
      expect(error.message).toContain('no creation rule matched')
      expect(error.message).not.toContain('super-secret')
      const exists = yield* workspace.fs.exists(workspace.target)
      const entries = yield* workspace.fs.readDirectory(workspace.directory).pipe(Effect.orDie)
      expect(exists).toBe(false)
      expect(entries).toEqual([])
    }),
  ).pipe(provideNodeServices),
)

it.effect('wraps a workspace failure before writing', () =>
  inTempWorkspace((root) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const failure = WorkspaceNotFound.make({ from: root, cause: new Error('boom') })
      const error = yield* ensureValues(
        makeRunnerRun(() => Effect.die('sops must not run')),
        makeWorkspace(Effect.fail(failure)),
        foundationLocator,
        ['smtp_password'],
        [],
      ).pipe(Effect.flip)

      const exists = yield* fileSystem.exists(path.join(root, 'config'))
      expect(error._tag).toBe('SecretAccessError')
      if (error._tag !== 'SecretAccessError') return
      expect(error.file).toBe('config/secrets')
      expect(error.cause).toBe(failure)
      expect(exists).toBe(false)
    }),
  ).pipe(provideNodeServices),
)

it.effect('removes the temporary file when chmod fails after encryption', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const simulation = makeSimulation({ [workspace.target]: { smtp_password: 'old' } })
      const runner = sopsRunner(simulation)
      const failingFileSystem = Layer.effect(
        FileSystem.FileSystem,
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem
          return FileSystem.makeNoop({
            ...fileSystem,
            chmod: () => Effect.die(new Error('chmod failed')),
          })
        }),
      ).pipe(Layer.provide(NodeFileSystem.layer))
      yield* workspace.fs.makeDirectory(workspace.directory, { recursive: true }).pipe(Effect.orDie)
      yield* workspace.fs.writeFileString(workspace.target, 'AGE-CIPHERTEXT').pipe(Effect.orDie)

      const exit = yield* ensureValues(
        runner,
        makeWorkspace(Effect.succeed(workspace.root)),
        foundationLocator,
        ['github_authentication_only_token'],
        ['super-secret'],
        failingFileSystem,
      ).pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      yield* expectSecretState(workspace, 'AGE-CIPHERTEXT')
    }),
  ).pipe(provideNodeServices),
)

it.effect('removes the temporary file when the write is interrupted', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const simulation = makeSimulation({ [workspace.target]: { smtp_password: 'old' } })
      const runner = sopsRunner(simulation)
      const blockingFileSystem = Layer.effect(
        FileSystem.FileSystem,
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem
          return FileSystem.makeNoop({
            ...fileSystem,
            chmod: () =>
              Effect.gen(function* () {
                yield* Deferred.succeed(started, undefined)
                return yield* Effect.never
              }),
          })
        }),
      ).pipe(Layer.provide(NodeFileSystem.layer))
      yield* workspace.fs.makeDirectory(workspace.directory, { recursive: true }).pipe(Effect.orDie)
      yield* workspace.fs.writeFileString(workspace.target, 'AGE-CIPHERTEXT').pipe(Effect.orDie)

      const fiber = yield* ensureValues(
        runner,
        makeWorkspace(Effect.succeed(workspace.root)),
        foundationLocator,
        ['github_authentication_only_token'],
        ['hunter2'],
        blockingFileSystem,
      ).pipe(Effect.forkChild)
      yield* Deferred.await(started)
      yield* Fiber.interrupt(fiber)

      yield* expectSecretState(workspace, 'AGE-CIPHERTEXT')
    }),
  ).pipe(provideNodeServices),
)

const loadFixtures = () =>
  Effect.gen(function* () {
    const manifest = yield* Manifest.fromUnknown(validManifest)
    const host = Option.getOrThrow(manifest.resolveHost('intel-nixos'))
    const user = Option.getOrThrow(manifest.resolveUser('alice'))
    return { host, user }
  })

const HOST_FILE = 'hosts/intel-nixos.yaml'
const USER_FILE = 'users/alice.yaml'
const TOFU_FILE = 'tofu/foundation.yaml'

const secretPath = (relativePath: string) => `/repo/config/secrets/${relativePath}`

const hostRequirement = (host: Host, key: string): SecretRequirement => ({
  locator: { kind: 'host', name: host.name },
  key,
})

const userRequirement = (user: User, key: string): SecretRequirement => ({
  locator: { kind: 'user', name: user.name },
  key,
})

const tofuRequirement = (stage: TofuStage, key: string): SecretRequirement => ({
  locator: { kind: 'tofu', stage },
  key,
})

interface MemoryFileSystem {
  readonly files: Map<string, string>
  readonly fs: FileSystem.FileSystem
}

/** A FileSystem stub that keeps file contents in memory for one ensure pass. */
const makeMemoryFileSystem = (initialPaths: ReadonlyArray<string> = []): MemoryFileSystem => {
  const files = new Map(initialPaths.map((target) => [target, 'CIPHERTEXT']))

  const fs = FileSystem.makeNoop({
    exists: (target) => Effect.succeed(files.has(target)),
    makeDirectory: () => Effect.void,
    writeFile: (target, data) =>
      Effect.sync(() => {
        files.set(target, new TextDecoder().decode(data))
      }),
    chmod: () => Effect.void,
    rename: (from, to) =>
      Effect.sync(() => {
        const content = files.get(from)

        if (content !== undefined) {
          files.delete(from)
          files.set(to, content)
        }
      }),
    remove: (target) =>
      Effect.sync(() => {
        files.delete(target)
      }),
  })

  return { files, fs }
}

interface EnsureState extends Simulation {
  readonly files: Map<string, string>
  readonly fs: FileSystem.FileSystem
  readonly runner: CommandRunnerApi
}

const makeEnsureState = (
  initial: {
    readonly plaintext?: Readonly<Record<string, Readonly<Record<string, string>>>>
    readonly files?: ReadonlyArray<string>
    readonly applyWrites?: boolean
  } = {},
): EnsureState => {
  const simulation = makeSimulation(initial.plaintext)
  const memory = makeMemoryFileSystem(initial.files)
  return {
    ...simulation,
    files: memory.files,
    fs: memory.fs,
    runner: sopsRunner(simulation, { applyWrites: initial.applyWrites }),
  }
}

const runEnsure = (
  state: EnsureState,
  requirements: ReadonlyArray<SecretRequirement>,
  options: { readonly interactive: boolean; readonly terminal?: Terminal.Terminal },
) =>
  Effect.gen(function* () {
    const secretService = yield* SecretService
    yield* secretService.ensure(requirements)
  }).pipe(
    provideSecret(
      state.runner,
      makeWorkspace(Effect.succeed('/repo')),
      Layer.succeed(FileSystem.FileSystem, state.fs),
      options,
    ),
  )

it.effect('reports missing and empty values with descriptions when non-interactive', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeEnsureState({
      plaintext: {
        [secretPath(HOST_FILE)]: { smtp_password: '', unrelated: 'kept' },
      },
      files: [secretPath(HOST_FILE)],
    })

    const error = yield* runEnsure(
      state,
      [
        hostRequirement(host, 'smtp_password'),
        hostRequirement(host, 'github_authentication_only_token'),
        hostRequirement(host, 'smtp_password'),
      ],
      { interactive: false },
    ).pipe(Effect.flip)

    expect(error._tag).toBe('MissingSecretsError')
    if (error._tag !== 'MissingSecretsError') return
    expect(error.items).toEqual([
      { file: HOST_FILE, key: 'smtp_password', description: 'SMTP password' },
      {
        file: HOST_FILE,
        key: 'github_authentication_only_token',
        description: 'GitHub authentication-only token',
      },
    ])
    expect(error.message).toContain(`${HOST_FILE}: smtp_password`)
    expect(error.message).toContain('Run interactively')
    expect(state.encrypts).toEqual([])
  }),
)

it.effect('returns without writing when every required value is present', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeEnsureState({
      plaintext: { [secretPath(HOST_FILE)]: { smtp_password: 'present' } },
      files: [secretPath(HOST_FILE)],
    })

    yield* runEnsure(state, [hostRequirement(host, 'smtp_password')], {
      interactive: false,
    })

    expect(state.encrypts).toEqual([])
    expect(state.files.get(secretPath(HOST_FILE))).toBe('CIPHERTEXT')
  }),
)

it.effect('treats an unregistered key as a defect before prompting or writing', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeEnsureState()

    const defect = yield* runEnsure(state, [hostRequirement(host, 'UNKNOWN_KEY')], {
      interactive: true,
    }).pipe(Effect.catchDefect(Effect.succeed))

    expect(defect).toBeInstanceOf(Error)
    if (!(defect instanceof Error)) return
    expect(defect.message).toContain(`${HOST_FILE}: UNKNOWN_KEY`)
    expect(defect.message).toContain('blueprints/secret.ts')
    expect(state.encrypts).toEqual([])
    expect(state.files.size).toBe(0)
  }),
)

it.effect('generates a missing host secret interactively', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeEnsureState()
    const terminal = yield* scriptedTerminal(['hunter2'])

    yield* runEnsure(state, [hostRequirement(host, 'smtp_password')], {
      interactive: true,
      terminal,
    })

    expect(state.encrypts).toEqual([secretPath(HOST_FILE)])
    expect(state.store.get(secretPath(HOST_FILE))).toEqual({ smtp_password: 'hunter2' })
    expect(state.files.get(secretPath(HOST_FILE))).toBe(`CIPHERTEXT:${secretPath(HOST_FILE)}`)
    expect(state.calls[0]?.stdin).toBe(JSON.stringify({ smtp_password: 'hunter2' }))
  }),
)

it.effect('generates a missing user secret in an existing file', () =>
  Effect.gen(function* () {
    const { user } = yield* loadFixtures()
    const state = makeEnsureState({
      plaintext: { [secretPath(USER_FILE)]: { present: 'kept' } },
      files: [secretPath(USER_FILE)],
    })
    const terminal = yield* scriptedTerminal(['gh-token'])

    yield* runEnsure(state, [userRequirement(user, 'github_authentication_only_token')], {
      interactive: true,
      terminal,
    })

    expect(state.encrypts).toEqual([secretPath(USER_FILE)])
    expect(state.calls.find((call) => call.args.includes('encrypt'))?.stdin).toBe(
      JSON.stringify({
        github_authentication_only_token: 'gh-token',
        present: 'kept',
      }),
    )
    expect(state.store.get(secretPath(USER_FILE))).toEqual({
      present: 'kept',
      github_authentication_only_token: 'gh-token',
    })
  }),
)

it.effect('generates a missing stage secret', () =>
  Effect.gen(function* () {
    const state = makeEnsureState()
    const terminal = yield* scriptedTerminal(['access-key'])

    yield* runEnsure(state, [tofuRequirement('foundation', 'AWS_ACCESS_KEY_ID')], {
      interactive: true,
      terminal,
    })

    expect(state.encrypts).toEqual([secretPath(TOFU_FILE)])
    expect(state.store.get(secretPath(TOFU_FILE))).toEqual({ AWS_ACCESS_KEY_ID: 'access-key' })
  }),
)

it.effect('writes each affected file in file order', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeEnsureState()
    const terminal = yield* scriptedTerminal(['smtp-password', 'smtp-password'])

    yield* runEnsure(
      state,
      [tofuRequirement('foundation', 'smtp_password'), hostRequirement(host, 'smtp_password')],
      { interactive: true, terminal },
    )

    expect(state.encrypts).toEqual([secretPath(HOST_FILE), secretPath(TOFU_FILE)])
  }),
)

it.effect('verifies only the files it wrote', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeEnsureState({
      plaintext: { [secretPath(HOST_FILE)]: { smtp_password: 'present' } },
      files: [secretPath(HOST_FILE)],
    })
    const terminal = yield* scriptedTerminal(['new-password'])

    yield* runEnsure(
      state,
      [hostRequirement(host, 'smtp_password'), tofuRequirement('foundation', 'smtp_password')],
      { interactive: true, terminal },
    )

    expect(state.encrypts).toEqual([secretPath(TOFU_FILE)])
    expect(state.decrypts).toEqual([secretPath(HOST_FILE), secretPath(TOFU_FILE)])
  }),
)

it.effect('generates every value before writing when a prompt is cancelled', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeEnsureState()
    const terminal = yield* scriptedTerminal(['smtp-password'], { endQueue: true })

    const error = yield* runEnsure(
      state,
      [hostRequirement(host, 'smtp_password'), tofuRequirement('foundation', 'smtp_password')],
      { interactive: true, terminal },
    ).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.file).toBe(TOFU_FILE)
    expect(error.cause).toMatchObject({ _tag: 'QuitError' })
    expect(state.encrypts).toEqual([])
    expect(state.files.size).toBe(0)
  }),
)

it.effect('treats a failed post-write verification as a defect', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeEnsureState({ applyWrites: false })
    const terminal = yield* scriptedTerminal(['hunter2'])

    const defect = yield* runEnsure(state, [hostRequirement(host, 'smtp_password')], {
      interactive: true,
      terminal,
    }).pipe(Effect.catchDefect(Effect.succeed))

    expect(defect).toBeInstanceOf(Error)
    if (!(defect instanceof Error)) return
    expect(defect.message).toContain(`${HOST_FILE}: smtp_password`)
    expect(defect.message).toContain('still missing')
    expect(defect.message).not.toContain('hunter2')
    expect(state.encrypts).toEqual([secretPath(HOST_FILE)])
  }),
)

it.effect('wraps a failed secret read', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeEnsureState({
      files: [secretPath(HOST_FILE)],
    })
    const runner = sopsRunner(state, {
      decryptResult: () => ({
        exitCode: 2,
        stdout: '{"SECRET":"do-not-leak"}',
        stderr: 'age: no identity matched',
      }),
    })

    const error = yield* runEnsure({ ...state, runner }, [hostRequirement(host, 'x')], {
      interactive: false,
    }).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.file).toBe(HOST_FILE)
    expect(error.cause).toMatchObject({ _tag: 'CommandExitNonZero', exitCode: 2 })
    expect(error.message).toContain('age: no identity matched')
    expect(error.message).not.toContain('do-not-leak')
    expect(state.encrypts).toEqual([])
  }),
)

it.effect('wraps a failed generator command', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeEnsureState()
    const failure = CommandRunError.make({
      command: 'nix shell nixpkgs#libargon2',
      cause: new Error('spawn failed'),
    })
    const runner = makeRunnerRun(() => Effect.fail(failure))
    const terminal = yield* scriptedTerminal(['password123', 'password123'])

    const error = yield* runEnsure(
      { ...state, runner },
      [hostRequirement(host, 'vaultwarden_admin_token')],
      { interactive: true, terminal },
    ).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.file).toBe(HOST_FILE)
    expect(error.cause).toBe(failure)
    expect(state.encrypts).toEqual([])
    expect(state.files.size).toBe(0)
  }),
)

import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import { expect, it } from '@effect/vitest'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as Stream from 'effect/Stream'

import { CommandRunError, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi, CommandRunResult } from '#/services/command-runner.ts'
import { Secret, SecretLive } from '#/services/secret.ts'
import { Workspace, WorkspaceNotFound } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'
import { makeRunnerRun, makeWorkspace } from '#/test-support.ts'
import type { RunnerCall } from '#/test-support.ts'

const id = 'tofu/foundation'
const file = '/repo/config/secrets/tofu/foundation.yaml'
const config = '/repo/config/.sops.yaml'
const parseReason = 'expected a flat JSON object with string values'

const decrypt = (
  runner: CommandRunnerApi,
  workspace: WorkspaceApi = makeWorkspace(Effect.succeed('/repo')),
  secretId: string = id,
) =>
  Effect.gen(function* () {
    const secret = yield* Secret
    return yield* secret.decrypt({ id: secretId })
  }).pipe(
    // This test layer has no scoped resources, so building it per invocation is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(
      SecretLive.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(CommandRunner, runner),
            Layer.succeed(Workspace, workspace),
            FileSystem.layerNoop({}),
            Path.layer,
          ),
        ),
      ),
    ),
  )

const recordingRunner = (calls: RunnerCall[], result: CommandRunResult) =>
  makeRunnerRun((command, args, options) =>
    Effect.sync(() => {
      calls.push({ command, args, options })
      return result
    }),
  )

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
        options: undefined,
      },
    ])
  })
})

it.effect('strips an explicit .yaml suffix when resolving the id', () => {
  const calls: RunnerCall[] = []
  const runner = recordingRunner(calls, { exitCode: 0, stdout: '{}', stderr: '' })

  return Effect.gen(function* () {
    yield* decrypt(runner, makeWorkspace(Effect.succeed('/repo')), `${id}.yaml`)

    expect(calls[0]?.args).toEqual(['--config', config, 'decrypt', '--output-type', 'json', file])
  })
})

const invalidIdCases = [
  { name: 'an empty id', id: '', reason: 'the id must not be empty' },
  {
    name: 'an absolute path',
    id: '/etc/passwd',
    reason: 'the id must be relative to config/secrets',
  },
  {
    name: 'a parent traversal',
    id: '../manifest',
    reason: 'the id must stay within config/secrets',
  },
  {
    name: 'a parent segment that stays inside',
    id: 'hosts/intel-nixos/../m1-mac',
    reason: "the id must not contain empty, '.' or '..' path segments",
  },
  {
    name: 'a dot segment',
    id: 'hosts/./intel-nixos',
    reason: "the id must not contain empty, '.' or '..' path segments",
  },
  {
    name: 'an empty segment',
    id: 'hosts//intel-nixos',
    reason: "the id must not contain empty, '.' or '..' path segments",
  },
  {
    name: 'a trailing slash',
    id: 'hosts/intel-nixos/',
    reason: "the id must not contain empty, '.' or '..' path segments",
  },
  {
    name: 'an empty file name',
    id: '.yaml',
    reason: "the id must not contain empty, '.' or '..' path segments",
  },
  {
    name: 'a backslash separator',
    id: 'hosts\\intel-nixos',
    reason: "the id must use '/' as the path separator",
  },
  {
    name: 'a yml extension',
    id: 'hosts/intel-nixos.yml',
    reason: "the id must use '.yaml' or omit the extension",
  },
] as const

for (const invalid of invalidIdCases) {
  it.effect(`rejects ${invalid.name}`, () => {
    const runner = makeRunnerRun(() => Effect.die('sops must not run'))

    return Effect.gen(function* () {
      const error = yield* decrypt(runner, makeWorkspace(Effect.succeed('/repo')), invalid.id).pipe(
        Effect.flip,
      )

      expect(error._tag).toBe('SecretIdError')
      if (error._tag !== 'SecretIdError') return
      expect(error.reason).toBe(invalid.reason)
      expect(error.message).toContain(`Invalid secret id '${invalid.id}'`)
    })
  })
}

it.effect('fails on a non-zero sops exit without leaking stdout', () => {
  const runner = recordingRunner([], {
    exitCode: 2,
    stdout: '{"SECRET":"do-not-leak"}',
    stderr: 'age: no identity matched',
  })

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretDecryptError')
    if (error._tag !== 'SecretDecryptError') return
    expect(error.exitCode).toBe(2)
    expect(error.message).toContain('age: no identity matched')
    expect(error.message).not.toContain('do-not-leak')
  })
})

it.effect('omits an empty sops stderr from the error message', () => {
  const runner = recordingRunner([], { exitCode: 1, stdout: '', stderr: '  ' })

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error._tag).toBe('SecretDecryptError')
    if (error._tag !== 'SecretDecryptError') return
    expect(error.message).toBe(
      `Failed to decrypt ${file} with ${config}:\n  sops exited with code 1`,
    )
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

it.effect('propagates a sops spawn failure', () => {
  const failure = CommandRunError.make({
    command: 'sops --config /repo/config/.sops.yaml decrypt',
    cause: new Error('spawn failed'),
  })
  const runner = makeRunnerRun(() => Effect.fail(failure))

  return Effect.gen(function* () {
    const error = yield* decrypt(runner).pipe(Effect.flip)

    expect(error).toBe(failure)
  })
})

it.effect('propagates a workspace resolution failure', () => {
  const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })
  const workspace = Effect.fail(failure).pipe(makeWorkspace)
  const runner = makeRunnerRun(() => Effect.die('unused'))

  return Effect.gen(function* () {
    const error = yield* decrypt(runner, workspace).pipe(Effect.flip)

    expect(error).toBe(failure)
  })
})

interface StdinCall {
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly stdin: string
}

const stdinRunner = (calls: StdinCall[], result: CommandRunResult) =>
  makeRunnerRun((command, args, options) =>
    Effect.gen(function* () {
      const input = options?.stdin
      const stdin =
        input === undefined
          ? ''
          : typeof input === 'string'
            ? input
            : yield* Stream.mkString(Stream.decodeText(input as Stream.Stream<Uint8Array>))

      calls.push({ command, args, stdin })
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
    const fs = yield* FileSystem.FileSystem
    return yield* Effect.acquireUseRelease(
      fs.makeTempDirectory({ prefix: 'ordo-secret-test-' }).pipe(Effect.orDie),
      use,
      (root) => fs.remove(root, { recursive: true, force: true }).pipe(Effect.orDie),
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
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = path.join(root, 'config/secrets/tofu')
      const target = path.join(directory, 'foundation.yaml')
      const config = path.join(root, 'config/.sops.yaml')
      return yield* use({ root, fs, path, directory, target, config })
    }),
  )

const setValues = (
  runner: CommandRunnerApi,
  workspace: WorkspaceApi,
  values: Readonly<Record<string, string>>,
  secretId: string = id,
) =>
  Effect.gen(function* () {
    const secret = yield* Secret
    yield* secret.set({ id: secretId, values })
  }).pipe(
    // This test layer has no scoped resources, so building it per invocation is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(
      SecretLive.pipe(
        Layer.provide(
          Layer.mergeAll(Layer.succeed(CommandRunner, runner), Layer.succeed(Workspace, workspace)),
        ),
      ),
    ),
  )

const writeValues = (
  runner: CommandRunnerApi,
  root: string,
  values: Readonly<Record<string, string>>,
  secretId: string = id,
) => setValues(runner, makeWorkspace(Effect.succeed(root)), values, secretId)

const tempPattern = /^\.ordo-secret-[0-9a-f]{24}\.yaml$/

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

it.effect('updates an existing file through a same-directory temporary copy', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const calls: StdinCall[] = []
      const runner = stdinRunner(calls, { exitCode: 0, stdout: '', stderr: '' })
      const ciphertext = new TextEncoder().encode('AGE-CIPHERTEXT')
      yield* workspace.fs.makeDirectory(workspace.directory, { recursive: true }).pipe(Effect.orDie)
      yield* workspace.fs.writeFile(workspace.target, ciphertext).pipe(Effect.orDie)

      yield* writeValues(runner, workspace.root, { smtp_password: 'hunter2' })

      expect(calls).toHaveLength(1)
      const args = calls[0]?.args ?? []
      const temp = args[4] ?? ''
      expect(args.slice(0, 4)).toEqual(['--config', workspace.config, 'set', '--value-stdin'])
      expect(args[5]).toBe('["smtp_password"]')
      expect(workspace.path.dirname(temp)).toBe(workspace.directory)
      expect(workspace.path.basename(temp)).toMatch(tempPattern)
      expect(calls[0]?.stdin).toBe(JSON.stringify('hunter2'))

      yield* expectSecretState(workspace, 'AGE-CIPHERTEXT')
      const info = yield* workspace.fs.stat(workspace.target).pipe(Effect.orDie)
      expect(info.mode & 0o777).toBe(0o600)
    }),
  ).pipe(provideNodeServices),
)

it.effect('creates a missing file in one encryption without leftovers', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const calls: StdinCall[] = []
      const runner = stdinRunner(calls, {
        exitCode: 0,
        stdout: 'CREATED-CIPHERTEXT',
        stderr: '',
      })

      yield* writeValues(runner, workspace.root, { smtp_password: 'hunter2' })

      expect(calls).toEqual([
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
        },
      ])
      yield* expectSecretState(workspace, 'CREATED-CIPHERTEXT')
      const info = yield* workspace.fs.stat(workspace.target).pipe(Effect.orDie)
      expect(info.mode & 0o777).toBe(0o600)
    }),
  ).pipe(provideNodeServices),
)

it.effect('writes several values with one encryption for a new file', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const calls: StdinCall[] = []
      const runner = stdinRunner(calls, { exitCode: 0, stdout: 'CIPHERTEXT', stderr: '' })

      yield* writeValues(runner, workspace.root, { b: 'two', a: 'one' })

      expect(calls).toHaveLength(1)
      expect(calls[0]?.stdin).toBe(JSON.stringify({ a: 'one', b: 'two' }))
      yield* expectSecretState(workspace, 'CIPHERTEXT')
    }),
  ).pipe(provideNodeServices),
)

it.effect('applies one sops set per key for an existing file', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const calls: StdinCall[] = []
      const runner = stdinRunner(calls, { exitCode: 0, stdout: '', stderr: '' })
      yield* workspace.fs.makeDirectory(workspace.directory, { recursive: true }).pipe(Effect.orDie)
      yield* workspace.fs.writeFileString(workspace.target, 'AGE-CIPHERTEXT').pipe(Effect.orDie)

      yield* writeValues(runner, workspace.root, { b: 'two', a: 'one' })

      expect(calls.map((call) => call.args.slice(0, 4))).toEqual([
        ['--config', workspace.config, 'set', '--value-stdin'],
        ['--config', workspace.config, 'set', '--value-stdin'],
      ])
      expect(calls.map((call) => call.args[5])).toEqual(['["a"]', '["b"]'])
      expect(calls.map((call) => call.stdin)).toEqual([
        JSON.stringify('one'),
        JSON.stringify('two'),
      ])
      const temps = calls.map((call) => call.args[4] ?? '')
      expect(new Set(temps).size).toBe(1)
      expect(workspace.path.dirname(temps[0] ?? '')).toBe(workspace.directory)
      expect(workspace.path.basename(temps[0] ?? '')).toMatch(tempPattern)
      yield* expectSecretState(workspace, 'AGE-CIPHERTEXT')
    }),
  ).pipe(provideNodeServices),
)

it.effect('does nothing when there are no values to write', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const runner = makeRunnerRun(() => Effect.die('sops must not run'))

      yield* writeValues(runner, workspace.root, {})

      const exists = yield* workspace.fs.exists(workspace.directory)
      expect(exists).toBe(false)
    }),
  ).pipe(provideNodeServices),
)

it.effect('reports a failed set and removes the temporary file', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const calls: StdinCall[] = []
      const runner = stdinRunner(calls, {
        exitCode: 7,
        stdout: '',
        stderr: 'sops could not set the value',
      })
      yield* workspace.fs.makeDirectory(workspace.directory, { recursive: true }).pipe(Effect.orDie)
      yield* workspace.fs.writeFileString(workspace.target, 'AGE-CIPHERTEXT').pipe(Effect.orDie)

      const error = yield* writeValues(runner, workspace.root, {
        smtp_password: 'super-secret',
      }).pipe(Effect.flip)

      expect(error._tag).toBe('SecretSetError')
      if (error._tag !== 'SecretSetError') return
      expect(error.operation).toBe('set')
      expect(error.exitCode).toBe(7)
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
      const calls: StdinCall[] = []
      const runner = stdinRunner(calls, {
        exitCode: 3,
        stdout: '',
        stderr: 'no creation rule matched',
      })

      const error = yield* writeValues(runner, workspace.root, {
        smtp_password: 'super-secret',
      }).pipe(Effect.flip)

      expect(error._tag).toBe('SecretSetError')
      if (error._tag !== 'SecretSetError') return
      expect(error.operation).toBe('create')
      expect(error.exitCode).toBe(3)
      expect(error.message).toContain('no creation rule matched')
      expect(error.message).not.toContain('super-secret')
      const exists = yield* workspace.fs.exists(workspace.target)
      const entries = yield* workspace.fs.readDirectory(workspace.directory).pipe(Effect.orDie)
      expect(exists).toBe(false)
      expect(entries).toEqual([])
    }),
  ).pipe(provideNodeServices),
)

it.effect('rejects an invalid id before touching the filesystem', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const runner = makeRunnerRun(() => Effect.die('sops must not run'))

      const error = yield* writeValues(
        runner,
        workspace.root,
        { smtp_password: 'x' },
        '../outside',
      ).pipe(Effect.flip)

      const exists = yield* workspace.fs.exists(workspace.path.join(workspace.root, 'config'))
      expect(error._tag).toBe('SecretIdError')
      expect(exists).toBe(false)
    }),
  ).pipe(provideNodeServices),
)

it.effect('propagates a workspace failure before writing', () =>
  inTempWorkspace((root) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const failure = WorkspaceNotFound.make({ from: root, cause: new Error('boom') })
      const error = yield* setValues(
        makeRunnerRun(() => Effect.die('sops must not run')),
        makeWorkspace(Effect.fail(failure)),
        { smtp_password: 'x' },
      ).pipe(Effect.flip)

      const exists = yield* fs.exists(path.join(root, 'config'))
      expect(error).toBe(failure)
      expect(exists).toBe(false)
    }),
  ).pipe(provideNodeServices),
)

it.effect('removes the temporary file when the write is interrupted', () =>
  withSecretWorkspace((workspace) =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const runner = makeRunnerRun(() =>
        Effect.gen(function* () {
          yield* Deferred.succeed(started, undefined)
          return yield* Effect.never
        }),
      )
      yield* workspace.fs.makeDirectory(workspace.directory, { recursive: true }).pipe(Effect.orDie)
      yield* workspace.fs.writeFileString(workspace.target, 'AGE-CIPHERTEXT').pipe(Effect.orDie)

      const fiber = yield* writeValues(runner, workspace.root, {
        smtp_password: 'hunter2',
      }).pipe(Effect.forkChild)
      yield* Deferred.await(started)
      yield* Fiber.interrupt(fiber)

      yield* expectSecretState(workspace, 'AGE-CIPHERTEXT')
    }),
  ).pipe(provideNodeServices),
)

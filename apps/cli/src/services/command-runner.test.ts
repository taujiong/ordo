import { expect, it } from '@effect/vitest'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as PlatformError from 'effect/PlatformError'
import type * as ChildProcess from 'effect/process/ChildProcess'
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import * as CommandLine from 'effect/process/CommandLine'
import * as Sink from 'effect/Sink'
import * as Stream from 'effect/Stream'

import { CommandRunner, CommandRunnerLive } from '#/services/command-runner.ts'
import type { CommandRunResult } from '#/services/command-runner.ts'

interface ScriptedResult {
  readonly exitCode: number
  readonly stdout?: string
  readonly stderr?: string
}

interface SpawnCall {
  readonly key: string
  readonly options: ChildProcess.CommandOptions | undefined
}

interface HarnessApi {
  readonly calls: SpawnCall[]
  readonly script: (key: string, ...results: ScriptedResult[]) => void
  readonly next: (key: string) => ScriptedResult | undefined
  readonly record: (call: SpawnCall) => void
}

class Harness extends Context.Service<Harness, HarnessApi>()(
  '@ordo/cli/services/command-runner.test/Harness',
) {}

const HarnessLive = Layer.effect(
  Harness,
  Effect.sync(() => {
    const scripted = new Map<string, ScriptedResult[]>()
    const calls: SpawnCall[] = []

    return {
      calls,
      script: (key: string, ...results: ScriptedResult[]) => {
        scripted.set(key, [...(scripted.get(key) ?? []), ...results])
      },
      next: (key: string) => scripted.get(key)?.shift(),
      record: (call: SpawnCall) => {
        calls.push(call)
      },
    }
  }),
)

const encoder = new TextEncoder()

const bytes = (text: string) => encoder.encode(text)

const makeHandle = (
  result: ScriptedResult,
  options: ChildProcess.CommandOptions | undefined,
): ChildProcessSpawner.ChildProcessHandle =>
  ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(42),
    exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(result.exitCode)),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    stdin: Sink.drain,
    stdout: options?.stdout === 'pipe' ? Stream.make(bytes(result.stdout ?? '')) : Stream.empty,
    stderr: options?.stderr === 'pipe' ? Stream.make(bytes(result.stderr ?? '')) : Stream.empty,
    all: Stream.empty,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  })

const SpawnerLive = Layer.effect(
  ChildProcessSpawner.ChildProcessSpawner,
  Effect.gen(function* () {
    const harness = yield* Harness

    const spawn: ChildProcessSpawner.ChildProcessSpawner['Service']['spawn'] = (command) => {
      if (command._tag !== 'StandardCommand') {
        return Effect.die(new Error('piped commands are not supported by the fake spawner'))
      }

      const key = CommandLine.display([command.command, ...command.args])
      harness.record({ key, options: command.options })

      const next = harness.next(key)
      if (next === undefined) {
        return Effect.fail(
          PlatformError.systemError({
            _tag: 'NotFound',
            module: 'ChildProcess',
            method: 'spawn',
            description: `no scripted result for ${key}`,
          }),
        )
      }

      return Effect.succeed(makeHandle(next, command.options))
    }

    return ChildProcessSpawner.make(spawn)
  }),
)

const TestLayer = Layer.provideMerge(Layer.provide(CommandRunnerLive, SpawnerLive), HarnessLive)

it.layer(TestLayer, { buildPerTest: true })('CommandRunner', (it) => {
  it.effect('execute succeeds when the command exits with 0', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      harness.script('node --version', { exitCode: 0 })

      const commandRunner = yield* CommandRunner
      yield* commandRunner.execute('node', ['--version'], { cwd: '/tmp/work' })

      expect(harness.calls).toHaveLength(1)
      expect(harness.calls[0]?.key).toBe('node --version')
      expect(harness.calls[0]?.options?.cwd).toBe('/tmp/work')
    }),
  )

  it.effect('execute maps a non-zero exit to CommandExitNonZero', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      harness.script('node --version', { exitCode: 2 })

      const commandRunner = yield* CommandRunner
      const error = yield* commandRunner.execute('node', ['--version']).pipe(Effect.flip)

      expect(error._tag).toBe('CommandExitNonZero')
      if (error._tag !== 'CommandExitNonZero') {
        return yield* Effect.die(new Error('expected CommandExitNonZero'))
      }

      expect(error.command).toBe('node --version')
      expect(error.exitCode).toBe(2)
      expect(error.message).toBe('Command (node --version) exited with code 2')
    }),
  )

  it.effect('execute maps a spawn failure to CommandRunError', () =>
    Effect.gen(function* () {
      const commandRunner = yield* CommandRunner
      const error = yield* commandRunner.execute('node', ['--version']).pipe(Effect.flip)

      expect(error._tag).toBe('CommandRunError')
      if (error._tag !== 'CommandRunError') {
        return yield* Effect.die(new Error('expected CommandRunError'))
      }

      expect(error.command).toBe('node --version')
      expect(error.cause.message).toContain('no scripted result for node --version')
      expect(error.message).toContain('Failed to run command (node --version)')
    }),
  )

  it.effect('run captures exit code, stdout, and stderr', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      harness.script('node -e', { exitCode: 0, stdout: 'hello\n', stderr: 'warn\n' })

      const commandRunner = yield* CommandRunner
      const result = yield* commandRunner.run('node', ['-e'], { cwd: '/tmp/work' })

      expect(result).toEqual({ exitCode: 0, stdout: 'hello\n', stderr: 'warn\n' })
      expect(harness.calls).toHaveLength(1)
      expect(harness.calls[0]?.options).toMatchObject({
        cwd: '/tmp/work',
        stdout: 'pipe',
        stderr: 'pipe',
      })
    }),
  )

  it.effect('run returns a non-zero result instead of failing', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      harness.script('node -e', { exitCode: 2, stdout: 'out', stderr: 'err' })

      const commandRunner = yield* CommandRunner
      const result: CommandRunResult = yield* commandRunner.run('node', ['-e'])

      expect(result).toEqual({ exitCode: 2, stdout: 'out', stderr: 'err' })
    }),
  )

  it.effect('run with throwOnExitNonZero fails with the captured output', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      harness.script('node -e', { exitCode: 2, stdout: 'out\n', stderr: 'err\n' })

      const commandRunner = yield* CommandRunner
      const error = yield* commandRunner
        .run('node', ['-e'], { cwd: '/tmp/work', throwOnExitNonZero: true })
        .pipe(Effect.flip)

      expect(error._tag).toBe('CommandExitNonZero')
      if (error._tag !== 'CommandExitNonZero') {
        return yield* Effect.die(new Error('expected CommandExitNonZero'))
      }

      expect(error.command).toBe('node -e')
      expect(error.exitCode).toBe(2)
      expect(error.stdout).toBe('out\n')
      expect(error.stderr).toBe('err\n')
      expect(error.message).toBe('Command (node -e) exited with code 2\nerr')
      expect(error.message).not.toContain('out')
      expect(harness.calls[0]?.options).toMatchObject({
        cwd: '/tmp/work',
        stdout: 'pipe',
        stderr: 'pipe',
      })
      expect(harness.calls[0]?.options).not.toHaveProperty('throwOnExitNonZero')
    }),
  )

  it.effect('run with throwOnExitNonZero returns a zero exit result', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      harness.script('node -e', { exitCode: 0, stdout: 'hello\n', stderr: '' })

      const commandRunner = yield* CommandRunner
      const result = yield* commandRunner.run('node', ['-e'], { throwOnExitNonZero: true })

      expect(result).toEqual({ exitCode: 0, stdout: 'hello\n', stderr: '' })
    }),
  )

  it.effect('run maps a spawn failure to CommandRunError', () =>
    Effect.gen(function* () {
      const commandRunner = yield* CommandRunner
      const error = yield* commandRunner.run('node', ['-e']).pipe(Effect.flip)

      expect(error._tag).toBe('CommandRunError')
      expect(error.command).toBe('node -e')
      expect(error.message).toContain('Failed to run command (node -e)')
    }),
  )

  it.effect('run returns empty strings when streams are empty', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      harness.script('node -e', { exitCode: 0 })

      const commandRunner = yield* CommandRunner
      const result = yield* commandRunner.run('node', ['-e'])

      expect(result).toEqual({ exitCode: 0, stdout: '', stderr: '' })
    }),
  )
})

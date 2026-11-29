import { expect, it } from '@effect/vitest'
import * as Array from 'effect/Array'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import type * as ChildProcess from 'effect/process/ChildProcess'

import { CommandExitNonZero, CommandRunError, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi, CommandRunResult } from '#/services/command-runner.ts'
import { Workspace, WorkspaceLive } from '#/services/workspace.ts'

interface RunnerCall {
  readonly method: 'run' | 'execute'
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly options: ChildProcess.CommandOptions | undefined
}

interface HarnessApi {
  readonly calls: RunnerCall[]
  run: (call: RunnerCall) => Effect.Effect<CommandRunResult, CommandRunError>
  execute: (call: RunnerCall) => Effect.Effect<void, CommandExitNonZero | CommandRunError>
}

class Harness extends Context.Service<Harness, HarnessApi>()(
  '@ordo/cli/services/workspace.test/Harness',
) {}

const HarnessLive = Layer.effect(
  Harness,
  Effect.sync(() => {
    const calls: RunnerCall[] = []

    return {
      calls,
      run: () => Effect.die('run not configured'),
      execute: () => Effect.die('execute not configured'),
    }
  }),
)

const RunnerLive = Layer.effect(
  CommandRunner,
  Effect.gen(function* () {
    const harness = yield* Harness

    const api: CommandRunnerApi = {
      run: (command, args, options) => {
        const call: RunnerCall = { method: 'run', command, args, options }
        harness.calls.push(call)
        return harness.run(call)
      },
      execute: (command, args, options) => {
        const call: RunnerCall = { method: 'execute', command, args, options }
        harness.calls.push(call)
        return harness.execute(call)
      },
    }

    return CommandRunner.of(api)
  }),
)

const TestLayer = Layer.provideMerge(
  Layer.provide(WorkspaceLive, Layer.merge(RunnerLive, Path.layer)),
  HarnessLive,
)

const setGitRoot = (harness: HarnessApi, stdout: string, stderr = '') => {
  harness.run = () => Effect.succeed({ exitCode: 0, stdout, stderr })
}

const setGitRootFailure = (harness: HarnessApi, exitCode: number, stderr = '') => {
  harness.run = () => Effect.succeed({ exitCode, stdout: '', stderr })
}

it.layer(TestLayer, { buildPerTest: true })('Workspace', (it) => {
  it.effect('root resolves the git top level and trims trailing whitespace', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRoot(harness, '/repo\n')

      const workspace = yield* Workspace
      const root = yield* workspace.root

      expect(root).toBe('/repo')
      expect(harness.calls).toHaveLength(1)
      expect(harness.calls[0]).toMatchObject({
        method: 'run',
        command: 'git',
        args: ['rev-parse', '--show-toplevel'],
      })
    }),
  )

  it.effect('configRoot joins the git root with config', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRoot(harness, '/repo\n')

      const workspace = yield* Workspace
      const configRoot = yield* workspace.configRoot

      expect(configRoot).toBe('/repo/config')
    }),
  )

  it.effect('root resolves the git top level only once', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRoot(harness, '/repo\n')

      const workspace = yield* Workspace
      const first = yield* workspace.root
      const second = yield* workspace.root

      expect(first).toBe('/repo')
      expect(second).toBe('/repo')
      expect(Array.filter(harness.calls, (call) => call.method === 'run')).toHaveLength(1)
    }),
  )

  it.effect('root reports a non-zero git exit with its stderr', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRootFailure(harness, 128, 'fatal: not a git repository\n')

      const workspace = yield* Workspace
      const error = yield* workspace.root.pipe(Effect.flip)

      expect(error._tag).toBe('WorkspaceNotFound')
      expect(error.from).toBe(process.cwd())
      expect(error.cause.message).toBe('fatal: not a git repository')
      expect(error.message).toBe(
        `Failed to resolve the workspace root from ${process.cwd()}:\n  fatal: not a git repository`,
      )
    }),
  )

  it.effect('root reports a non-zero git exit without stderr using the exit code', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRootFailure(harness, 128)

      const workspace = yield* Workspace
      const error = yield* workspace.root.pipe(Effect.flip)

      expect(error._tag).toBe('WorkspaceNotFound')
      expect(error.cause.message).toBe('git rev-parse --show-toplevel exited with code 128')
    }),
  )

  it.effect('root rejects an empty git top level', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRoot(harness, '  \n')

      const workspace = yield* Workspace
      const error = yield* workspace.root.pipe(Effect.flip)

      expect(error._tag).toBe('WorkspaceNotFound')
      expect(error.cause.message).toBe('git rev-parse --show-toplevel returned an empty path')
    }),
  )

  it.effect('root maps and caches a CommandRunner failure', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      const runError = CommandRunError.make({
        command: 'git rev-parse --show-toplevel',
        cause: new Error('spawn failed'),
      })
      harness.run = () => Effect.fail(runError)

      const workspace = yield* Workspace
      const first = yield* workspace.root.pipe(Effect.flip)
      const second = yield* workspace.root.pipe(Effect.flip)

      expect(first._tag).toBe('WorkspaceNotFound')
      expect(first.cause).toBe(runError)
      expect(first.message).toContain('Failed to run command (git rev-parse --show-toplevel)')
      expect(second.message).toBe(first.message)
      expect(Array.filter(harness.calls, (call) => call.method === 'run')).toHaveLength(1)
    }),
  )

  it.effect('status reports installed hooks and probes them from the root', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRoot(harness, '/repo\n')
      harness.execute = (call) => {
        expect(call).toMatchObject({
          method: 'execute',
          command: 'lefthook',
          args: ['check-install'],
        })
        expect(call.options?.cwd).toBe('/repo')
        return Effect.void
      }

      const workspace = yield* Workspace
      const status = yield* workspace.status

      expect(status).toEqual({ root: '/repo', gitHooksInstalled: true })
      expect(Array.map(harness.calls, (call) => call.method)).toEqual(['run', 'execute'])
    }),
  )

  it.effect('status reports missing hooks when the probe exits non-zero', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRoot(harness, '/repo\n')
      harness.execute = () =>
        Effect.fail(CommandExitNonZero.make({ command: 'lefthook check-install', exitCode: 1 }))

      const workspace = yield* Workspace
      const status = yield* workspace.status

      expect(status).toEqual({ root: '/repo', gitHooksInstalled: false })
    }),
  )

  it.effect('status reports missing hooks when lefthook cannot run', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRoot(harness, '/repo\n')
      harness.execute = () =>
        Effect.fail(
          CommandRunError.make({
            command: 'lefthook check-install',
            cause: new Error('lefthook not found'),
          }),
        )

      const workspace = yield* Workspace
      const status = yield* workspace.status

      expect(status).toEqual({ root: '/repo', gitHooksInstalled: false })
    }),
  )
})

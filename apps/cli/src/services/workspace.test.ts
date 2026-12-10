import { expect, it } from '@effect/vitest'
import * as Array from 'effect/Array'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'

import { CommandExitNonZero, CommandRunError, CommandRunner } from '#/services/command-runner.ts'
import type {
  CommandRunnerApi,
  CommandRunOptions,
  CommandRunResult,
} from '#/services/command-runner.ts'
import { WorkspaceLive, WorkspaceService } from '#/services/workspace.ts'

interface RunnerCall {
  readonly method: 'run'
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly options: CommandRunOptions | undefined
}

interface HarnessApi {
  readonly calls: RunnerCall[]
  run: (call: RunnerCall) => Effect.Effect<CommandRunResult, CommandRunError | CommandExitNonZero>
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
      execute: () => Effect.die('execute not configured'),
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
  harness.run = () =>
    Effect.fail(
      CommandExitNonZero.make({
        command: 'git rev-parse --show-toplevel',
        exitCode,
        stdout: '',
        stderr,
      }),
    )
}

it.layer(TestLayer, { buildPerTest: true })('WorkspaceService', (it) => {
  it.effect('root resolves the git top level and trims trailing whitespace', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRoot(harness, '/repo\n')

      const workspaceService = yield* WorkspaceService
      const root = yield* workspaceService.root

      expect(root).toBe('/repo')
      expect(harness.calls).toHaveLength(1)
      expect(harness.calls[0]).toMatchObject({
        method: 'run',
        command: 'git',
        args: ['rev-parse', '--show-toplevel'],
        options: { throwOnExitNonZero: true },
      })
    }),
  )

  it.effect('configRoot joins the git root with config', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRoot(harness, '/repo\n')

      const workspaceService = yield* WorkspaceService
      const configRoot = yield* workspaceService.configRoot

      expect(configRoot).toBe('/repo/config')
    }),
  )

  it.effect('root resolves the git top level only once', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRoot(harness, '/repo\n')

      const workspaceService = yield* WorkspaceService
      const first = yield* workspaceService.root
      const second = yield* workspaceService.root

      expect(first).toBe('/repo')
      expect(second).toBe('/repo')
      expect(Array.filter(harness.calls, (call) => call.method === 'run')).toHaveLength(1)
    }),
  )

  it.effect('root reports a non-zero git exit with its stderr', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRootFailure(harness, 128, 'fatal: not a git repository\n')

      const workspaceService = yield* WorkspaceService
      const error = yield* workspaceService.root.pipe(Effect.flip)

      expect(error._tag).toBe('WorkspaceNotFound')
      expect(error.from).toBe(process.cwd())
      expect(error.cause.message).toBe(
        'Command (git rev-parse --show-toplevel) exited with code 128\nfatal: not a git repository',
      )
      expect(error.message).toBe(
        `Failed to resolve the workspace root from ${process.cwd()}:\n  Command (git rev-parse --show-toplevel) exited with code 128\nfatal: not a git repository`,
      )
    }),
  )

  it.effect('root reports a non-zero git exit without stderr using the exit code', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRootFailure(harness, 128)

      const workspaceService = yield* WorkspaceService
      const error = yield* workspaceService.root.pipe(Effect.flip)

      expect(error._tag).toBe('WorkspaceNotFound')
      expect(error.cause.message).toBe(
        'Command (git rev-parse --show-toplevel) exited with code 128',
      )
    }),
  )

  it.effect('root rejects an empty git top level', () =>
    Effect.gen(function* () {
      const harness = yield* Harness
      setGitRoot(harness, '  \n')

      const workspaceService = yield* WorkspaceService
      const error = yield* workspaceService.root.pipe(Effect.flip)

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

      const workspaceService = yield* WorkspaceService
      const first = yield* workspaceService.root.pipe(Effect.flip)
      const second = yield* workspaceService.root.pipe(Effect.flip)

      expect(first._tag).toBe('WorkspaceNotFound')
      expect(first.cause).toBe(runError)
      expect(first.message).toContain('Failed to run command (git rev-parse --show-toplevel)')
      expect(second.message).toBe(first.message)
      expect(Array.filter(harness.calls, (call) => call.method === 'run')).toHaveLength(1)
    }),
  )
})

import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ChildProcess from 'effect/process/ChildProcess'
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import * as CommandLine from 'effect/process/CommandLine'
import * as Schema from 'effect/Schema'
import * as Stream from 'effect/Stream'
import * as String from 'effect/String'

/**
 * A command that exited non-zero. `run` with `throwOnExitNonZero` sets both
 * captured streams; `execute` inherits them and leaves both unset.
 */
export class CommandExitNonZero extends Schema.TaggedError<CommandExitNonZero, {}>()(
  'CommandExitNonZero',
  {
    command: Schema.String,
    exitCode: Schema.Finite,
    stdout: Schema.optional(Schema.String),
    stderr: Schema.optional(Schema.String),
  },
) {
  override get message() {
    const detail = String.trim(this.stderr ?? '')
    return `Command (${this.command}) exited with code ${this.exitCode}${detail === '' ? '' : `\n${detail}`}`
  }
}

export class CommandRunError extends Schema.TaggedError<CommandRunError, {}>()('CommandRunError', {
  command: Schema.String,
  cause: Schema.ErrorInstance(),
}) {
  override get message() {
    return `Failed to run command (${this.command}):\n  ${this.cause.message}`
  }
}

export interface CommandRunResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

export type CommandRunOptions = Omit<ChildProcess.CommandOptions, 'stdout' | 'stderr'> & {
  readonly throwOnExitNonZero?: boolean
}

export interface CommandRunnerApi {
  readonly execute: (
    command: string,
    args: ReadonlyArray<string>,
    options?: ChildProcess.CommandOptions,
  ) => Effect.Effect<void, CommandExitNonZero | CommandRunError>
  readonly run: (
    command: string,
    args: ReadonlyArray<string>,
    options?: CommandRunOptions,
  ) => Effect.Effect<CommandRunResult, CommandRunError | CommandExitNonZero>
}

export class CommandRunner extends Context.Service<CommandRunner, CommandRunnerApi>()(
  '@ordo/cli/services/command-runner/CommandRunner',
) {}

export const CommandRunnerLive = Layer.effect(
  CommandRunner,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

    const execute = (
      command: string,
      args: ReadonlyArray<string>,
      options?: ChildProcess.CommandOptions,
    ) => {
      const commandText = CommandLine.display([command, ...args])

      return Effect.gen(function* () {
        const exitCode = yield* spawner
          .exitCode(ChildProcess.make(command, args, options))
          .pipe(Effect.mapError((cause) => CommandRunError.make({ command: commandText, cause })))

        if (exitCode !== 0) {
          return yield* CommandExitNonZero.make({ command: commandText, exitCode })
        }
      })
    }

    const run = (command: string, args: ReadonlyArray<string>, options?: CommandRunOptions) => {
      const commandText = CommandLine.display([command, ...args])
      const { throwOnExitNonZero = false, ...spawnOptions } = options ?? {}

      return Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* spawner.spawn(
            ChildProcess.make(command, args, { ...spawnOptions, stdout: 'pipe', stderr: 'pipe' }),
          )

          const result = yield* Effect.all(
            {
              exitCode: handle.exitCode,
              stdout: handle.stdout.pipe(Stream.decodeText, Stream.mkString),
              stderr: handle.stderr.pipe(Stream.decodeText, Stream.mkString),
            },
            { concurrency: 'unbounded' },
          )

          return {
            exitCode: Number(result.exitCode),
            stdout: result.stdout,
            stderr: result.stderr,
          }
        }),
      ).pipe(
        Effect.mapError((cause) => CommandRunError.make({ command: commandText, cause })),
        Effect.filterOrFail(
          (result) => !throwOnExitNonZero || result.exitCode === 0,
          (result) =>
            CommandExitNonZero.make({
              command: commandText,
              exitCode: result.exitCode,
              stdout: result.stdout,
              stderr: result.stderr,
            }),
        ),
      )
    }

    return CommandRunner.of({ execute, run })
  }),
)

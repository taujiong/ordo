import * as Array from 'effect/Array'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Effect from 'effect/Effect'

import { TOFU_STAGES } from '#/blueprints/tofu.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import { TofuService } from '#/services/tofu.ts'
import { WorkspaceService } from '#/services/workspace.ts'
import { toCliError } from '#/utils/error.ts'

const ROLES = ['author', 'guest'] as const

export const bootstrapCommand = Command.make(
  'bootstrap',
  {
    role: Flag.Literals('role', ROLES).pipe(
      Flag.withDefault('guest'),
      Flag.withDescription(
        'author has full context and access to the repository, its secrets, and its data, and can run every command; guest just cloned the repository with no keys or data and can only use commands that need no credentials (default: guest)',
      ),
    ),
  },
  ({ role }) =>
    Effect.gen(function* () {
      const workspaceService = yield* WorkspaceService
      const commandRunner = yield* CommandRunner
      const tofuService = yield* TofuService

      const root = yield* workspaceService.root
      yield* commandRunner.execute('lefthook', ['install'], {
        cwd: root,
        stdin: 'inherit',
        stdout: 'inherit',
        stderr: 'inherit',
      })

      const initArgs =
        role === 'author' ? ['init', '-input=false'] : ['init', '-input=false', '-backend=false']

      for (const stage of TOFU_STAGES) {
        yield* tofuService.invokeTofu(stage, initArgs)
      }
    }).pipe(Effect.mapError(toCliError)),
).pipe(
  Command.withDescription('Initialize the workspace for development'),
  Command.withExamples(({ commandPath }) => {
    const command = Array.join(commandPath, ' ')

    return [
      {
        command,
        description:
          'Initialize as a guest (the default): you just cloned the repository with no keys or data and can only use commands that need no credentials',
      },
      {
        command: `${command} --role author`,
        description:
          'Initialize as the author: you have full context and access to the repository, its secrets, and its data, and can run every command',
      },
    ]
  }),
)

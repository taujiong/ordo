import * as Argument from 'effect/cli/Argument'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'

import { CommandRunner } from '#/services/command-runner.ts'
import { Tofu, TOFU_STAGES } from '#/services/tofu.ts'
import { Workspace } from '#/services/workspace.ts'
import { toCliError } from '#/utils/error.ts'

const ROLES = ['author', 'guest'] as const

export const bootstrapCommand = Command.make(
  'bootstrap',
  {
    role: Argument.Literals('role', ROLES).pipe(
      Argument.withDefault('guest'),
      Argument.withDescription(
        'author initializes the remote backend; guest skips it and only installs providers',
      ),
    ),
  },
  ({ role }) =>
    Effect.gen(function* () {
      const workspace = yield* Workspace
      const runner = yield* CommandRunner
      const tofu = yield* Tofu

      const root = yield* workspace.root
      yield* runner.execute('lefthook', ['install'], {
        cwd: root,
        stdin: 'inherit',
        stdout: 'inherit',
        stderr: 'inherit',
      })

      const initArgs =
        role === 'author' ? ['init', '-input=false'] : ['init', '-input=false', '-backend=false']

      for (const stage of TOFU_STAGES) {
        yield* tofu.invokeTofu(stage, initArgs, { injectSecrets: role === 'author' })
      }
    }).pipe(Effect.mapError(toCliError)),
).pipe(Command.withDescription('Initialize the workspace for development'))

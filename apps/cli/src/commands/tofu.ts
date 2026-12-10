import * as Array from 'effect/Array'
import * as Argument from 'effect/cli/Argument'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'

import { TOFU_STAGES } from '#/blueprints/tofu.ts'
import { TofuService } from '#/services/tofu.ts'
import { toCliError } from '#/utils/error.ts'

export const tofuCommand = Command.make(
  'tofu',
  {
    stage: Argument.Literals('stage', TOFU_STAGES).pipe(
      Argument.withDescription(`OpenTofu stage to run (${Array.join(TOFU_STAGES, ', ')})`),
    ),
    args: Argument.String('args').pipe(
      Argument.variadic(),
      Argument.withDescription('Arguments forwarded to OpenTofu; put flags after --'),
    ),
  },
  ({ args, stage }) =>
    Effect.gen(function* () {
      const tofuService = yield* TofuService
      yield* tofuService.invokeTofu(stage, args)
    }).pipe(Effect.mapError(toCliError)),
).pipe(
  Command.withDescription('Run OpenTofu for a stage'),
  Command.withExamples(({ commandPath }) => {
    const command = Array.join(commandPath, ' ')

    return [
      {
        command: `${command} foundation plan`,
        description: 'Plan the foundation stage',
      },
      {
        command: `${command} foundation apply -- -auto-approve`,
        description: 'Apply the foundation stage',
      },
      {
        command: `${command} platform plan`,
        description: 'Plan the platform stage',
      },
      {
        command: `${command} foundation init -- -backend=false`,
        description: 'Initialize the stage without the remote backend or credentials',
      },
    ]
  }),
)

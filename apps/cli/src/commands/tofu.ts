import * as Array from 'effect/Array'
import * as Argument from 'effect/cli/Argument'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'

import { Tofu, TOFU_STAGES } from '#/services/tofu.ts'
import { toCliError } from '#/utils/error.ts'

export const tofuCommand = Command.make(
  'tofu',
  {
    stage: Argument.Literals('stage', TOFU_STAGES).pipe(
      Argument.withDescription(`OpenTofu stage to run (${Array.join(TOFU_STAGES, ', ')})`),
    ),
    args: Argument.String('args').pipe(
      Argument.variadic(),
      Argument.withDescription('Arguments forwarded to OpenTofu; precede flags with --'),
    ),
  },
  ({ args, stage }) =>
    Effect.gen(function* () {
      const tofu = yield* Tofu
      yield* tofu.invokeTofu(stage, args)
    }).pipe(Effect.mapError(toCliError)),
).pipe(
  Command.withDescription('Run OpenTofu for a stage'),
  Command.withExamples(({ commandPath }) => [
    {
      command: `${Array.join(commandPath, ' ')} foundation plan`,
      description: 'Plan the foundation stage',
    },
    {
      command: `${Array.join(commandPath, ' ')} foundation apply -- -auto-approve`,
      description: 'Apply the foundation stage',
    },
    {
      command: `${Array.join(commandPath, ' ')} platform plan`,
      description: 'Plan the platform stage',
    },
  ]),
)

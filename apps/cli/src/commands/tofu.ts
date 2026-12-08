import * as Array from 'effect/Array'
import * as Argument from 'effect/cli/Argument'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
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
      Argument.withDescription('Arguments forwarded to OpenTofu; put flags after --'),
    ),
    skipSecretCheck: Flag.Boolean('skip-secret-check').pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        'Skip checking and generating missing sops secrets before the command (default: false)',
      ),
    ),
  },
  ({ args, skipSecretCheck, stage }) =>
    Effect.gen(function* () {
      const tofu = yield* Tofu
      yield* tofu.invokeTofu(stage, args, { checkSecrets: !skipSecretCheck })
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
    {
      command: `${Array.join(commandPath, ' ')} foundation plan --skip-secret-check`,
      description: 'Plan without checking or generating missing sops secrets',
    },
  ]),
)

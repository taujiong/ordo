import * as Command from 'effect/cli/Command'

import { deployCommand } from '#/commands/host/deploy.ts'
import { validateCommand } from '#/commands/host/validate.ts'

export const hostCommand = Command.make('host').pipe(
  Command.withDescription('Manage Unix hosts'),
  Command.withSubcommands([deployCommand, validateCommand]),
)

import * as Command from 'effect/cli/Command'

import { deployCommand } from '#/commands/host/deploy.ts'

export const hostCommand = Command.make('host').pipe(
  Command.withDescription('Manage Unix hosts'),
  Command.withSubcommands([deployCommand]),
)

import * as Command from 'effect/cli/Command'

import { workspaceCommand } from '#/commands/workspace/index.ts'

export const program = Command.make('ordo').pipe(
  Command.withDescription('Internal CLI tool for ordo'),
  Command.withSubcommands([workspaceCommand]),
)

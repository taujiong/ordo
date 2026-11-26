import * as Command from 'effect/cli/Command'

import { tofuCommand } from '#/commands/tofu.ts'
import { workspaceCommand } from '#/commands/workspace/index.ts'

export const program = Command.make('ordo').pipe(
  Command.withDescription('Internal CLI tool for ordo'),
  Command.withSubcommands([workspaceCommand, tofuCommand]),
)

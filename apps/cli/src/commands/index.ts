import * as Command from 'effect/cli/Command'

import { hostCommand } from '#/commands/host/index.ts'
import { secretCommand } from '#/commands/secret/index.ts'
import { tofuCommand } from '#/commands/tofu.ts'
import { workspaceCommand } from '#/commands/workspace/index.ts'

export const program = Command.make('ordo').pipe(
  Command.withDescription('Internal CLI tool for ordo'),
  Command.withSubcommands([hostCommand, workspaceCommand, tofuCommand, secretCommand]),
)

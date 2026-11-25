import * as Command from 'effect/cli/Command'

import { bootstrapCommand } from '#/commands/workspace/bootstrap.ts'
import { statusCommand } from '#/commands/workspace/status.ts'

export const workspaceCommand = Command.make('workspace').pipe(
  Command.withAlias('ws'),
  Command.withDescription('Work with the current ordo workspace'),
  Command.withSubcommands([bootstrapCommand, statusCommand]),
)

import * as Command from 'effect/cli/Command'

import { decryptCommand } from '#/commands/secret/decrypt.ts'

export const secretCommand = Command.make('secret').pipe(
  Command.withDescription('Work with workspace secrets'),
  Command.withSubcommands([decryptCommand]),
)

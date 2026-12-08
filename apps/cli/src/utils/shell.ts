import * as Effect from 'effect/Effect'
import * as Stdio from 'effect/Stdio'

/** Whether standard input is attached to a terminal, so prompts can run safely. */
export const isInteractiveShell: Effect.Effect<boolean, never, Stdio.Stdio> = Effect.flatMap(
  Stdio.Stdio,
  (stdio) => stdio.stdinIsTerminal,
)

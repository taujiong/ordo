import * as CliError from 'effect/cli/CliError'
import * as Predicate from 'effect/Predicate'

export const toCliError = (error: unknown): CliError.CliError => {
  if (CliError.isCliError(error)) {
    return error
  }

  return CliError.UserError.make({
    cause: error,
    userMessage: Predicate.isError(error) ? error.message : String(error),
  })
}

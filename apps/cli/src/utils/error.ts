import * as CliError from 'effect/cli/CliError'
import * as Predicate from 'effect/Predicate'

/** Builds a user-facing error, deriving the cause from the message when none is given. */
// Called with a message at failure sites; a pipeable form adds no value.
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature
export const makeUserError = (
  message: string,
  cause: unknown = new Error(message),
): CliError.UserError => CliError.UserError.make({ cause, userMessage: message })

export const toCliError = (error: unknown): CliError.CliError => {
  if (CliError.isCliError(error)) {
    return error
  }

  return makeUserError(Predicate.isError(error) ? error.message : String(error), error)
}

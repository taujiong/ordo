import * as Prompt from 'effect/cli/Prompt'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Redacted from 'effect/Redacted'
import * as Schema from 'effect/Schema'
import * as Stdio from 'effect/Stdio'
import * as String from 'effect/String'
import * as Terminal from 'effect/Terminal'

/** The prompt was cancelled or failed; `cause` carries the underlying failure. */
export class PromptError extends Schema.TaggedError<PromptError, {}>()('PromptError', {
  cause: Schema.ErrorInstance(),
}) {
  override get message() {
    if (Terminal.isQuitError(this.cause)) {
      return 'The prompt was cancelled.'
    }

    const detail = String.trim(this.cause.message)
    return detail === '' ? 'The prompt failed.' : `The prompt failed:\n  ${detail}`
  }
}

export interface PromptTextOptions {
  readonly message: string
  /** Effectful validation; a failure message is shown and the prompt repeats. */
  readonly validate?: (value: string) => Effect.Effect<string, string>
  /** Hide the typed value, for password prompts. */
  readonly redact?: boolean
  /** Ask twice and fail with PromptError when the values do not match. */
  readonly confirm?: boolean
}

export interface PromptApi {
  readonly isInteractive: Effect.Effect<boolean>
  readonly text: (options: PromptTextOptions) => Effect.Effect<string, PromptError>
}

export class PromptService extends Context.Service<PromptService, PromptApi>()(
  '@ordo/cli/services/prompt/PromptService',
) {}

export const PromptLive = Layer.effect(
  PromptService,
  Effect.gen(function* () {
    const stdio = yield* Stdio.Stdio
    const promptEnvironment = yield* Effect.context<Prompt.Environment>()

    const run = <Output>(prompt: Prompt.Prompt<Output>) =>
      Prompt.run(prompt).pipe(
        Effect.provide(promptEnvironment),
        Effect.mapError((cause) => PromptError.make({ cause })),
      )

    const askOnce = (options: PromptTextOptions): Effect.Effect<string, PromptError> => {
      const textOptions = {
        message: options.message,
        ...(options.validate === undefined ? {} : { validate: options.validate }),
      }

      return options.redact === true
        ? run(Prompt.Password(textOptions).pipe(Prompt.map(Redacted.value)))
        : run(Prompt.String(textOptions))
    }

    const text = (options: PromptTextOptions): Effect.Effect<string, PromptError> => {
      if (options.confirm !== true) {
        return askOnce(options)
      }

      return Effect.gen(function* () {
        const first = yield* askOnce(options)
        const second = yield* askOnce({
          ...options,
          message: `Confirm ${options.message}`,
        })

        if (first === second) {
          return first
        }

        return yield* PromptError.make({ cause: new Error('Values did not match') })
      })
    }

    return PromptService.of({
      isInteractive: stdio.stdinIsTerminal,
      text,
    })
  }),
)

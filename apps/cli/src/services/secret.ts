import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'
import * as String from 'effect/String'

import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunError } from '#/services/command-runner.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'

/** Workspace-relative path to the sops configuration shared by every secret file. */
const sopsConfigPath = 'config/.sops.yaml'

const SecretValues = Schema.Record(Schema.String, Schema.String)

export class SecretDecryptError extends Schema.TaggedError<SecretDecryptError, {}>()(
  'SecretDecryptError',
  {
    file: Schema.String,
    config: Schema.String,
    exitCode: Schema.Finite,
    stderr: Schema.String,
  },
) {
  override get message() {
    const detail = String.trim(this.stderr)
    return `Failed to decrypt ${this.file} with ${this.config}:\n  sops exited with code ${this.exitCode}${detail === '' ? '' : `\n${detail}`}`
  }
}

export class SecretParseError extends Schema.TaggedError<SecretParseError, {}>()(
  'SecretParseError',
  {
    file: Schema.String,
    config: Schema.String,
    reason: Schema.String,
  },
) {
  override get message() {
    return `Failed to parse the secrets decrypted from ${this.file} with ${this.config}:\n  ${this.reason}`
  }
}

export type SecretError =
  | SecretDecryptError
  | SecretParseError
  | CommandRunError
  | WorkspaceNotFound

export interface SecretDecryptOptions {
  readonly file: string
}

export interface SecretApi {
  readonly decrypt: (
    options: SecretDecryptOptions,
  ) => Effect.Effect<Readonly<Record<string, string>>, SecretError>
}

export class Secret extends Context.Service<Secret, SecretApi>()('@ordo/cli/services/secret') {}

export const SecretLive = Layer.effect(
  Secret,
  Effect.gen(function* () {
    const workspace = yield* Workspace
    const runner = yield* CommandRunner
    const path = yield* Path.Path

    const decrypt = ({ file }: SecretDecryptOptions) =>
      Effect.gen(function* () {
        const root = yield* workspace.root
        const config = path.join(root, sopsConfigPath)

        // `--config` is a global sops flag and must precede the subcommand.
        const result = yield* runner.run('sops', [
          '--config',
          config,
          'decrypt',
          '--output-type',
          'json',
          file,
        ])

        if (result.exitCode !== 0) {
          return yield* SecretDecryptError.make({
            file,
            config,
            exitCode: result.exitCode,
            stderr: result.stderr,
          })
        }

        // Replace the decode failure deliberately: sops output can contain
        // secrets, so no raw output or parser message may reach an error message.
        return yield* Schema.decodeEffect(Schema.fromJsonString(SecretValues))(result.stdout).pipe(
          Effect.mapError(() =>
            SecretParseError.make({
              file,
              config,
              reason: 'expected a flat JSON object with string values',
            }),
          ),
        )
      })

    return Secret.of({ decrypt })
  }),
)

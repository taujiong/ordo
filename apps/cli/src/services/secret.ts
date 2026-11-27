import * as Array from 'effect/Array'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'
import * as String from 'effect/String'

import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunError } from '#/services/command-runner.ts'
import { Workspace } from '#/services/workspace.ts'
import type { WorkspaceNotFound } from '#/services/workspace.ts'

/** Workspace-relative path to the sops configuration shared by every secret file. */
const sopsConfigPath = 'config/.sops.yaml'

/** Workspace-relative directory that holds every sops secret file. */
const secretsDirectory = 'config/secrets'

const yamlExtension = '.yaml'

/** Flat key/value shape produced by every secret file and injected as environment variables. */
export const SecretValues = Schema.Record(Schema.String, Schema.String)

export class SecretIdError extends Schema.TaggedError<SecretIdError, {}>()('SecretIdError', {
  id: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `Invalid secret id '${this.id}': ${this.reason}`
  }
}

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
  | SecretIdError
  | SecretDecryptError
  | SecretParseError
  | CommandRunError
  | WorkspaceNotFound

export interface SecretDecryptOptions {
  readonly id: string
}

export interface SecretApi {
  readonly decrypt: (
    options: SecretDecryptOptions,
  ) => Effect.Effect<Readonly<Record<string, string>>, SecretError>
}

export class Secret extends Context.Service<Secret, SecretApi>()('@ordo/cli/services/secret') {}

const invalidId = (id: string, reason: string) => SecretIdError.make({ id, reason })

const resolveSecretFile = (id: string, root: string, path: Path.Path) =>
  Effect.gen(function* () {
    if (id === '') {
      return yield* invalidId(id, 'the id must not be empty')
    }

    if (path.isAbsolute(id)) {
      return yield* invalidId(id, 'the id must be relative to config/secrets')
    }

    if (String.includes('\\')(id)) {
      return yield* invalidId(id, "the id must use '/' as the path separator")
    }

    if (String.endsWith('.yml')(id)) {
      return yield* invalidId(id, `the id must use '${yamlExtension}' or omit the extension`)
    }

    const withoutExtension = String.endsWith(yamlExtension)(id)
      ? String.slice(0, -yamlExtension.length)(id)
      : id
    const base = path.join(root, secretsDirectory)
    const file = path.resolveWithin(base, `${withoutExtension}${yamlExtension}`)

    if (Option.isNone(file)) {
      return yield* invalidId(id, 'the id must stay within config/secrets')
    }

    // `resolveWithin` is lexical: it does not follow symlinks, so the secret
    // directory is still trusted workspace state rather than a sandbox.
    const segments = String.split(withoutExtension, '/')

    if (Array.some(segments, (segment) => segment === '' || segment === '.' || segment === '..')) {
      return yield* invalidId(id, "the id must not contain empty, '.' or '..' path segments")
    }

    return file.value
  })

export const SecretLive = Layer.effect(
  Secret,
  Effect.gen(function* () {
    const workspace = yield* Workspace
    const runner = yield* CommandRunner
    const path = yield* Path.Path

    const decrypt = ({ id }: SecretDecryptOptions) =>
      Effect.gen(function* () {
        const root = yield* workspace.root
        const file = yield* resolveSecretFile(id, root, path)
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

// `randomBytes` is synchronous and needs no service; the CLI only runs on Node.
// oxlint-disable-next-line effecttsgo/node-builtin-import
import { randomBytes } from 'node:crypto'

import * as Array from 'effect/Array'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Order from 'effect/Order'
import * as Path from 'effect/Path'
import * as Record from 'effect/Record'
import * as Schema from 'effect/Schema'
import * as Stream from 'effect/Stream'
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
const SecretValues = Schema.Record(Schema.String, Schema.String)

const encodeStdin = (text: string): Stream.Stream<Uint8Array> =>
  Stream.make(new TextEncoder().encode(text))

// The inputs are plain strings and string records, so JSON.stringify cannot throw.
// oxlint-disable-next-line effecttsgo/global-json
const encodeJson = (value: unknown): string => JSON.stringify(value)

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

export class SecretSetError extends Schema.TaggedError<SecretSetError, {}>()('SecretSetError', {
  file: Schema.String,
  operation: Schema.Literals(['set', 'create']),
  exitCode: Schema.Finite,
  stderr: Schema.String,
}) {
  override get message() {
    const detail = String.trim(this.stderr)
    const action = this.operation === 'create' ? 'create' : 'update'
    return `Failed to ${action} ${this.file} with sops:\n  sops exited with code ${this.exitCode}${detail === '' ? '' : `\n${detail}`}`
  }
}

export type SecretError =
  | SecretIdError
  | SecretDecryptError
  | SecretParseError
  | SecretSetError
  | CommandRunError
  | WorkspaceNotFound

export interface SecretDecryptOptions {
  readonly id: string
}

export interface SecretSetOptions {
  readonly id: string
  readonly values: Readonly<Record<string, string>>
}

export interface SecretApi {
  readonly decrypt: (
    options: SecretDecryptOptions,
  ) => Effect.Effect<Readonly<Record<string, string>>, SecretError>
  readonly set: (options: SecretSetOptions) => Effect.Effect<void, SecretError>
}

export class Secret extends Context.Service<Secret, SecretApi>()('@ordo/cli/services/secret') {}

const invalidId = (id: string, reason: string) => SecretIdError.make({ id, reason })

/** Resolves a secret id under config/secrets to its absolute file path. */
// Shared by the ensure algorithm; a pipeable form adds no value.
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature
export const resolveSecretFilePath = (id: string, root: string, path: Path.Path) =>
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
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const decrypt = ({ id }: SecretDecryptOptions) =>
      Effect.gen(function* () {
        const root = yield* workspace.root
        const file = yield* resolveSecretFilePath(id, root, path)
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

    const set = ({ id, values }: SecretSetOptions) =>
      Effect.gen(function* () {
        const root = yield* workspace.root
        const file = yield* resolveSecretFilePath(id, root, path)
        const config = path.join(root, sopsConfigPath)

        const entries = Array.sortWith(Record.toEntries(values), ([key]) => key, Order.String)

        if (entries.length === 0) {
          return
        }

        const exists = yield* fs.exists(file).pipe(Effect.orDie)
        const directory = path.dirname(file)

        if (!exists) {
          yield* fs.makeDirectory(directory, { recursive: true }).pipe(Effect.orDie)
        }

        // `makeTempFile` creates a fresh mkdtemp directory around the file, which
        // would be left behind once the file is renamed out. A random name in the
        // target directory keeps the sops suffix and needs one cleanup path.
        const temp = path.join(
          directory,
          `.ordo-secret-${randomBytes(12).toString('hex')}${yamlExtension}`,
        )

        const write = Effect.gen(function* () {
          if (exists) {
            const ciphertext = yield* fs.readFile(file).pipe(Effect.orDie)
            yield* fs.writeFile(temp, ciphertext, { mode: 0o600 }).pipe(Effect.orDie)

            for (const [key, value] of entries) {
              // `sops set` reads the JSON-encoded value from stdin; the key still
              // appears in argv as a sops path.
              const result = yield* runner.run(
                'sops',
                ['--config', config, 'set', '--value-stdin', temp, encodeJson([key])],
                { stdin: encodeStdin(encodeJson(value)) },
              )

              if (result.exitCode !== 0) {
                return yield* SecretSetError.make({
                  file,
                  operation: 'set',
                  exitCode: result.exitCode,
                  stderr: result.stderr,
                })
              }
            }
          } else {
            const result = yield* runner.run(
              'sops',
              [
                '--config',
                config,
                'encrypt',
                '--input-type',
                'json',
                '--output-type',
                'yaml',
                '--filename-override',
                file,
              ],
              { stdin: encodeStdin(encodeJson(Record.fromEntries(entries))) },
            )

            if (result.exitCode !== 0) {
              return yield* SecretSetError.make({
                file,
                operation: 'create',
                exitCode: result.exitCode,
                stderr: result.stderr,
              })
            }

            yield* fs
              .writeFile(temp, new TextEncoder().encode(result.stdout), { mode: 0o600 })
              .pipe(Effect.orDie)
          }

          yield* fs.chmod(temp, 0o600).pipe(Effect.orDie)
          yield* fs.rename(temp, file).pipe(Effect.orDie)
        })

        // Clean up on success (after the rename), failure, and interruption.
        yield* write.pipe(Effect.ensuring(fs.remove(temp, { force: true }).pipe(Effect.orDie)))
      })

    return Secret.of({ decrypt, set })
  }),
)

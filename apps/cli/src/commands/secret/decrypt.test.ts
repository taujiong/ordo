import { expect, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as TestConsole from 'effect/testing/TestConsole'

import { decryptCommand } from '#/commands/secret/decrypt.ts'
import { Secret, SecretDecryptError, SecretIdError } from '#/services/secret.ts'
import type { SecretApi } from '#/services/secret.ts'
import { CliTestLayer, expectUserError, makeSecret } from '#/test-support.ts'

const runDecrypt = Command.runWith(decryptCommand, { version: '0.1.0' })

const withSecret =
  (secret: SecretApi) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.provideService(program, Secret, secret)

it.layer(CliTestLayer, { buildPerTest: true })('secret decrypt command', (it) => {
  it.effect('passes the id to the secret service and prints pretty JSON', () => {
    const ids: string[] = []
    const secret = makeSecret((options) =>
      Effect.sync(() => {
        ids.push(options.id)
        return {
          TAILSCALE_AUTH_KEY: 'tskey',
          SMTP_PASSWORD: 'smtp-password',
        }
      }),
    )

    return withSecret(secret)(
      Effect.gen(function* () {
        yield* runDecrypt(['hosts/intel-nixos'])

        expect(ids).toEqual(['hosts/intel-nixos'])

        const logs = yield* TestConsole.logLines
        expect(logs).toHaveLength(1)
        expect(String(logs[0])).toBe(`{
  "TAILSCALE_AUTH_KEY": "tskey",
  "SMTP_PASSWORD": "smtp-password"
}`)
      }),
    )
  })

  it.effect('prints an empty secret map as {}', () => {
    const secret = makeSecret(() => Effect.succeed({}))

    return withSecret(secret)(
      Effect.gen(function* () {
        yield* runDecrypt(['users/alice'])

        const logs = yield* TestConsole.logLines
        expect(logs).toHaveLength(1)
        expect(String(logs[0])).toBe('{}')
      }),
    )
  })

  it.effect('maps a SecretIdError to a UserError without writing stdout', () => {
    const failure = SecretIdError.make({
      id: 'hosts/nope',
      reason: 'the id must stay within config/secrets',
    })
    const secret = makeSecret(() => Effect.fail(failure))

    return withSecret(secret)(
      Effect.gen(function* () {
        const error = yield* runDecrypt(['hosts/nope']).pipe(Effect.flip)

        expectUserError(error)
        if (!CliError.isCliError(error)) return
        expect(CliError.getUserMessage(error)).toContain("Invalid secret id 'hosts/nope'")

        const logs = yield* TestConsole.logLines
        expect(logs).toHaveLength(0)
      }),
    )
  })

  it.effect('maps a decrypt failure to a UserError without writing stdout', () => {
    const failure = SecretDecryptError.make({
      file: '/repo/config/secrets/hosts/intel-nixos.yaml',
      config: '/repo/config/.sops.yaml',
      exitCode: 100,
      stderr: 'cannot operate on non-existent file',
    })
    const secret = makeSecret(() => Effect.fail(failure))

    return withSecret(secret)(
      Effect.gen(function* () {
        const error = yield* runDecrypt(['hosts/intel-nixos']).pipe(Effect.flip)

        expectUserError(error)
        if (!CliError.isCliError(error)) return
        expect(CliError.getUserMessage(error)).toContain('Failed to decrypt')

        const logs = yield* TestConsole.logLines
        expect(logs).toHaveLength(0)
      }),
    )
  })
})

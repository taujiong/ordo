import { expect, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'

import { tofuCommand } from '#/commands/tofu.ts'
import { CommandExitNonZero } from '#/services/command-runner.ts'
import { Tofu, TOFU_STAGES } from '#/services/tofu.ts'
import type { TofuApi } from '#/services/tofu.ts'
import { CliTestLayer, expectUserError, makeTofu } from '#/test-support.ts'
import type { TofuCall } from '#/test-support.ts'

const runTofuCli = (args: ReadonlyArray<string>) =>
  Command.runWith(tofuCommand, { version: '0.1.0' })(args)

const withTofu =
  (tofu: TofuApi) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.provideService(program, Tofu, tofu)

it.layer(CliTestLayer, { buildPerTest: true })('tofu command', (it) => {
  for (const stage of TOFU_STAGES) {
    it.effect(`invokes tofu for the ${stage} stage`, () => {
      const calls: TofuCall[] = []
      const tofu = makeTofu((invokedStage, args, options) =>
        Effect.sync(() => {
          calls.push({ stage: invokedStage, args, options })
        }),
      )

      return withTofu(tofu)(
        Effect.gen(function* () {
          yield* runTofuCli([stage, 'plan'])

          expect(calls).toEqual([{ stage, args: ['plan'], options: { checkSecrets: true } }])
        }),
      )
    })
  }

  it.effect('forwards flags after -- to tofu', () => {
    const calls: TofuCall[] = []
    const tofu = makeTofu((stage, args, options) =>
      Effect.sync(() => {
        calls.push({ stage, args, options })
      }),
    )

    return withTofu(tofu)(
      Effect.gen(function* () {
        yield* runTofuCli(['foundation', 'apply', '--', '-auto-approve'])

        expect(calls[0]?.args).toEqual(['apply', '-auto-approve'])
      }),
    )
  })

  it.effect('passes --skip-secret-check through to the service', () => {
    const calls: TofuCall[] = []
    const tofu = makeTofu((stage, args, options) =>
      Effect.sync(() => {
        calls.push({ stage, args, options })
      }),
    )

    return withTofu(tofu)(
      Effect.gen(function* () {
        yield* runTofuCli(['foundation', 'plan', '--skip-secret-check'])

        expect(calls).toEqual([
          { stage: 'foundation', args: ['plan'], options: { checkSecrets: false } },
        ])
      }),
    )
  })

  it.effect('renders a failed tofu invocation as a UserError', () => {
    const failure = CommandExitNonZero.make({ command: 'tofu plan', exitCode: 2 })
    const tofu = makeTofu(() => Effect.fail(failure))

    return withTofu(tofu)(
      Effect.gen(function* () {
        const error = yield* runTofuCli(['foundation', 'plan']).pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          'Command (tofu plan) exited with code 2',
        )
      }),
    )
  })
})

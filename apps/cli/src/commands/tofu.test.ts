import { expect, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'

import { TOFU_STAGES } from '#/blueprints/tofu.ts'
import { tofuCommand } from '#/commands/tofu.ts'
import { CommandExitNonZero } from '#/services/command-runner.ts'
import { TofuInvocationError, TofuService } from '#/services/tofu.ts'
import type { TofuApi } from '#/services/tofu.ts'
import { CliTestLayer, expectUserError, makeTofu } from '#/test-support.ts'
import type { TofuCall } from '#/test-support.ts'

const runTofuCli = (args: ReadonlyArray<string>) =>
  Command.runWith(tofuCommand, { version: '0.1.0' })(args)

const withTofu =
  (tofu: TofuApi) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.provideService(program, TofuService, tofu)

it.layer(CliTestLayer, { buildPerTest: true })('tofu command', (it) => {
  for (const stage of TOFU_STAGES) {
    it.effect(`invokes tofu for the ${stage} stage`, () => {
      const calls: TofuCall[] = []
      const tofu = makeTofu((invokedStage, args) =>
        Effect.sync(() => {
          calls.push({ stage: invokedStage, args })
        }),
      )

      return withTofu(tofu)(
        Effect.gen(function* () {
          yield* runTofuCli([stage, 'plan'])

          expect(calls).toEqual([{ stage, args: ['plan'] }])
        }),
      )
    })
  }

  it.effect('forwards flags after -- to tofu', () => {
    const calls: TofuCall[] = []
    const tofu = makeTofu((stage, args) =>
      Effect.sync(() => {
        calls.push({ stage, args })
      }),
    )

    return withTofu(tofu)(
      Effect.gen(function* () {
        yield* runTofuCli(['foundation', 'apply', '--', '-auto-approve'])

        expect(calls[0]?.args).toEqual(['apply', '-auto-approve'])
      }),
    )
  })

  it.effect('parses the credential-free init example', () => {
    const calls: TofuCall[] = []
    const tofu = makeTofu((stage, args) =>
      Effect.sync(() => {
        calls.push({ stage, args })
      }),
    )

    return withTofu(tofu)(
      Effect.gen(function* () {
        yield* runTofuCli(['foundation', 'init', '--', '-backend=false'])

        expect(calls).toEqual([{ stage: 'foundation', args: ['init', '-backend=false'] }])
      }),
    )
  })

  it.effect('renders a failed tofu invocation as a UserError', () => {
    const failure = TofuInvocationError.make({
      stage: 'foundation',
      cause: CommandExitNonZero.make({ command: 'tofu plan', exitCode: 2 }),
    })
    const tofu = makeTofu(() => Effect.fail(failure))

    return withTofu(tofu)(
      Effect.gen(function* () {
        const error = yield* runTofuCli(['foundation', 'plan']).pipe(Effect.flip)

        expectUserError(error)
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          'Failed to run OpenTofu for the foundation stage',
        )
        expect(CliError.getUserMessage(error as CliError.CliError)).toContain(
          'Command (tofu plan) exited with code 2',
        )
      }),
    )
  })
})

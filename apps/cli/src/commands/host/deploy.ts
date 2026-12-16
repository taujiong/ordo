import * as Array from 'effect/Array'
import * as Argument from 'effect/cli/Argument'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as String_ from 'effect/String'

import { CommandRunner } from '#/services/command-runner.ts'
import { HostService } from '#/services/host.ts'
import { NixService } from '#/services/nix.ts'
import { SecretService } from '#/services/secret.ts'
import { makeUserError, toCliError } from '#/utils/error.ts'

const splitForwardedArgs = (
  args: ReadonlyArray<string>,
): { readonly deployArgs: ReadonlyArray<string>; readonly nixArgs: ReadonlyArray<string> } => {
  const separator = args.indexOf('--')
  if (separator === -1) {
    return { deployArgs: args, nixArgs: [] }
  }

  return {
    deployArgs: args.slice(0, separator),
    nixArgs: args.slice(separator + 1),
  }
}

export const deployCommand = Command.make(
  'deploy',
  {
    host: Argument.String('host').pipe(
      Argument.withDescription('Host to deploy; must be a registered host'),
    ),
    args: Argument.String('args').pipe(
      Argument.variadic(),
      Argument.withDescription(
        'Arguments forwarded to deploy-rs; put flags after --. Use a second -- before Nix build arguments',
      ),
    ),
  },
  ({ args, host }) =>
    Effect.gen(function* () {
      if (String_.startsWith('-')(host)) {
        return yield* makeUserError(
          'Missing host before arguments. Usage: ordo host deploy <host> [<args>...].',
        )
      }

      const hostService = yield* HostService
      const commandRunner = yield* CommandRunner
      const nixService = yield* NixService
      const secretService = yield* SecretService

      const resolvedHost = yield* hostService.resolve(host)

      yield* nixService.generateManifest
      yield* secretService.generateConfig

      const { host: hostRequirements, user: userRequirements } =
        yield* nixService.getSopsSecrets(resolvedHost)

      yield* secretService.ensure([...hostRequirements, ...userRequirements])

      const forwarded = splitForwardedArgs(args)
      const deployArgs = [
        `.#${host}`,
        ...forwarded.deployArgs,
        ...(forwarded.nixArgs.length > 0 ? ['--', ...forwarded.nixArgs] : []),
      ]

      // Prepare after ensure so written secrets are part of the deployed tree.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const prepared = yield* nixService.prepare

          yield* commandRunner.execute('deploy', deployArgs, {
            cwd: prepared,
            stdin: 'inherit',
            stdout: 'inherit',
            stderr: 'inherit',
          })
        }),
      )
    }).pipe(Effect.mapError(toCliError)),
).pipe(
  Command.withDescription('Deploy the Nix configuration to a host'),
  Command.withExamples(({ commandPath }) => {
    const command = Array.join(commandPath, ' ')

    return [
      {
        command: `${command} example-host`,
        description: 'Deploy the configuration of a registered host',
      },
      {
        command: `${command} example-host -- --dry-activate`,
        description: 'Preview a host activation with deploy-rs',
      },
      {
        command: `${command} example-host -- -- --impure`,
        description: 'Pass Nix build arguments after the deploy-rs separator',
      },
    ]
  }),
)

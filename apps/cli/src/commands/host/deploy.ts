import * as Array from 'effect/Array'
import * as Argument from 'effect/cli/Argument'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as String_ from 'effect/String'

import { CommandRunner } from '#/services/command-runner.ts'
import { HostService } from '#/services/host.ts'
import { SecretService } from '#/services/secret.ts'
import { WorkspaceService } from '#/services/workspace.ts'
import { makeUserError, toCliError } from '#/utils/error.ts'
import { hostSecretRequirements, userSecretRequirements } from '#/utils/nix-sops-secret.ts'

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

      const workspaceService = yield* WorkspaceService
      const hostService = yield* HostService
      const commandRunner = yield* CommandRunner
      const secretService = yield* SecretService

      const root = yield* workspaceService.root
      const configRootPath = yield* workspaceService.configRoot
      const resolvedHost = yield* hostService.resolve(host)

      const [hostRequirements, userRequirements] = yield* Effect.all(
        [hostSecretRequirements(resolvedHost), userSecretRequirements(resolvedHost)],
        { concurrency: 'unbounded' },
      )

      yield* secretService.ensure([...hostRequirements, ...userRequirements])

      const forwarded = splitForwardedArgs(args)
      const configRoot = `path:${configRootPath}`
      const deployArgs = [
        `.#${host}`,
        ...forwarded.deployArgs,
        '--',
        '--override-input',
        'configRoot',
        configRoot,
        ...forwarded.nixArgs,
      ]

      yield* commandRunner.execute('deploy', deployArgs, {
        cwd: root,
        stdin: 'inherit',
        stdout: 'inherit',
        stderr: 'inherit',
      })
    }).pipe(Effect.mapError(toCliError)),
).pipe(
  Command.withDescription('Deploy the Nix configuration to a host'),
  Command.withExamples(({ commandPath }) => {
    const command = Array.join(commandPath, ' ')

    return [
      {
        command: `${command} intel-nixos`,
        description: 'Deploy the configuration of a host',
      },
      {
        command: `${command} intel-nixos -- --dry-activate`,
        description: 'Preview a host activation with deploy-rs',
      },
      {
        command: `${command} intel-nixos -- -- --impure`,
        description: 'Pass Nix build arguments after the deploy-rs separator',
      },
    ]
  }),
)

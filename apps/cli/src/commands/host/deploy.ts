import * as Array from 'effect/Array'
import * as Argument from 'effect/cli/Argument'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as String_ from 'effect/String'

import { CommandRunner } from '#/services/command-runner.ts'
import { HostService } from '#/services/host.ts'
import { ManifestService } from '#/services/manifest.ts'
import { Workspace } from '#/services/workspace.ts'
import { toCliError } from '#/utils/error.ts'
import { formatValidationIssues, unknownHostMessage } from '#/utils/validate.ts'

const splitForwardedArgs = (args: ReadonlyArray<string>) => {
  const separator = args.indexOf('--')
  if (separator === -1) {
    return { deployArgs: args, nixArgs: [] as ReadonlyArray<string> }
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
      Argument.withDescription('Host to deploy; must be a key in config/manifest.json'),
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
        const message = 'Missing host before arguments. Usage: ordo host deploy <host> [<args>...].'
        return yield* CliError.UserError.make({
          cause: new Error(message),
          userMessage: message,
        })
      }

      const workspace = yield* Workspace
      const manifestService = yield* ManifestService
      const hostService = yield* HostService
      const runner = yield* CommandRunner

      const root = yield* workspace.root
      const configRootPath = yield* workspace.configRoot
      const manifest = yield* manifestService.manifest

      const resolvedHost = manifest.resolveHost(host)
      if (Option.isNone(resolvedHost)) {
        return yield* CliError.UserError.make({
          cause: new Error(unknownHostMessage(manifest.hostNames)(host)),
        })
      }

      const referenceIssues = yield* manifestService.validate(manifest)
      const hostIssues = yield* hostService.validate(manifest, resolvedHost.value)
      const issues = [...referenceIssues, ...hostIssues]
      if (issues.length > 0) {
        const reason = formatValidationIssues(issues)
        const summary =
          referenceIssues.length > 0
            ? `Configuration validation failed before deploying '${host}':`
            : `Host '${host}' failed validation:`
        const message = `${summary}\n${reason}`

        return yield* CliError.UserError.make({
          cause: new Error(message),
          userMessage: message,
        })
      }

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

      yield* runner.execute('deploy', deployArgs, {
        cwd: root,
        stdin: 'inherit',
        stdout: 'inherit',
        stderr: 'inherit',
      })
    }).pipe(Effect.mapError(toCliError)),
).pipe(
  Command.withDescription('Deploy the Nix configuration to a host'),
  Command.withExamples(({ commandPath }) => [
    {
      command: `${Array.join(commandPath, ' ')} intel-nixos`,
      description: 'Deploy the configuration of a host',
    },
    {
      command: `${Array.join(commandPath, ' ')} intel-nixos -- --dry-activate`,
      description: 'Preview a host activation with deploy-rs',
    },
    {
      command: `${Array.join(commandPath, ' ')} intel-nixos -- -- --impure`,
      description: 'Pass Nix build arguments after the deploy-rs separator',
    },
  ]),
)

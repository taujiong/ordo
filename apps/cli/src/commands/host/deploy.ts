import { hostname } from 'node:os'

import * as Array from 'effect/Array'
import * as Argument from 'effect/cli/Argument'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Flag from 'effect/cli/Flag'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'

import { CommandRunner } from '#/services/command-runner.ts'
import { HostService } from '#/services/host.ts'
import { ManifestService } from '#/services/manifest.ts'
import { Workspace } from '#/services/workspace.ts'
import { toCliError } from '#/utils/error.ts'
import { formatValidationIssues } from '#/utils/validate.ts'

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
    host: Flag.String('host').pipe(
      Flag.optional,
      Flag.withDescription('Host to deploy (default: current hostname)'),
    ),
    args: Argument.String('args').pipe(
      Argument.variadic(),
      Argument.withDescription(
        'Arguments forwarded to deploy-rs; precede them with --. For deploy-rs build arguments, use an extra -- (`-- -- --impure`)',
      ),
    ),
  },
  ({ args, host }) => {
    const deployHost = Option.getOrElse(host, () => hostname())

    return Effect.gen(function* () {
      const workspace = yield* Workspace
      const manifestService = yield* ManifestService
      const hostService = yield* HostService
      const runner = yield* CommandRunner

      const root = yield* workspace.root
      const configRootPath = yield* workspace.configRoot
      const manifest = yield* manifestService.manifest

      const resolvedHost = manifest.resolveHost(deployHost)
      if (Option.isNone(resolvedHost)) {
        return yield* CliError.UserError.make({
          cause: new Error(
            `Host '${deployHost}' is not in config/manifest.json. Known hosts: ${Array.join(manifest.hostNames, ', ')}. Pass --host <host> or add the host.`,
          ),
        })
      }

      const referenceIssues = yield* manifestService.validate(manifest)
      const hostIssues = yield* hostService.validate(manifest, resolvedHost.value)
      const issues = [...referenceIssues, ...hostIssues]
      if (issues.length > 0) {
        const reason = formatValidationIssues(issues)
        const summary =
          referenceIssues.length > 0
            ? `Configuration validation failed before deploying '${deployHost}':`
            : `Host '${deployHost}' failed validation:`
        const message = `${summary}\n${reason}`

        return yield* CliError.UserError.make({
          cause: new Error(message),
          userMessage: message,
        })
      }

      const forwarded = splitForwardedArgs(args)
      const configRoot = `path:${configRootPath}`
      const deployArgs = [
        `.#${deployHost}`,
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
    }).pipe(Effect.mapError(toCliError))
  },
).pipe(
  Command.withDescription('Deploy the Nix configuration to a host (default: current hostname)'),
  Command.withExamples(({ commandPath }) => [
    {
      command: Array.join(commandPath, ' '),
      description: 'Deploy the configuration of the current hostname',
    },
    {
      command: `${Array.join(commandPath, ' ')} --host <host> -- --dry-activate`,
      description: 'Forward --dry-activate to deploy-rs for a specific host',
    },
  ]),
)

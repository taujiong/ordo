import * as Array from 'effect/Array'
import * as Argument from 'effect/cli/Argument'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'

import type { Manifest } from '#/models/manifest.ts'
import { HostService } from '#/services/host.ts'
import { ManifestService } from '#/services/manifest.ts'
import { ValidationOutputSchema, issuesFromManifestError } from '#/utils/validate.ts'
import type { ValidationIssue } from '#/utils/validate.ts'

const unknownHostIssues = (
  manifest: Manifest,
  hosts: ReadonlyArray<string>,
): ReadonlyArray<ValidationIssue> =>
  Array.flatMap(hosts, (name) =>
    Option.isSome(manifest.resolveHost(name))
      ? []
      : [
          {
            code: 'unknown-host' as const,
            host: name,
            message: `Host '${name}' is not in config/manifest.json. Known hosts: ${Array.join(manifest.hostNames, ', ')}.`,
          },
        ],
  )

/** A person-scoped file is checked once per host, so the same issue can repeat. */
const dedupeIssues = (issues: ReadonlyArray<ValidationIssue>): ReadonlyArray<ValidationIssue> =>
  Array.dedupeWith(
    issues,
    (left, right) =>
      left.code === right.code && left.path === right.path && left.message === right.message,
  )

const report = (issues: ReadonlyArray<ValidationIssue>, cause: Error) =>
  Effect.gen(function* () {
    const output = yield* Schema.encodeEffect(
      Schema.fromJsonString(ValidationOutputSchema, { space: 2 }),
    )({ issues: [...issues] }).pipe(Effect.orDie)

    yield* Console.log(output)

    return yield* CliError.UserError.make({
      cause,
      userMessage: `Configuration validation failed with ${issues.length} issue(s).`,
    })
  })

export const validateCommand = Command.make(
  'validate',
  {
    hosts: Argument.String('hosts').pipe(
      Argument.variadic(),
      Argument.withDescription('Hosts to validate (default: all hosts)'),
    ),
  },
  ({ hosts }) =>
    Effect.gen(function* () {
      const manifestService = yield* ManifestService
      const hostService = yield* HostService
      const result = yield* Effect.gen(function* () {
        const manifest = yield* manifestService.manifest
        const referenceIssues = yield* manifestService.validate(manifest)
        const requestedHosts = hosts.length === 0 ? manifest.hostNames : Array.dedupe(hosts)
        const selectedHosts = Array.flatMap(requestedHosts, (name) =>
          Option.toArray(manifest.resolveHost(name)),
        )
        const issues: Array<ValidationIssue> = [
          ...referenceIssues,
          ...unknownHostIssues(manifest, requestedHosts),
        ]

        for (const host of selectedHosts) {
          issues.push(...(yield* hostService.validate(manifest, host)))
        }

        return issues
      }).pipe(
        Effect.map((issues) => ({ _tag: 'validated' as const, issues })),
        Effect.catch((error) =>
          Effect.succeed({ _tag: 'failed' as const, issues: issuesFromManifestError(error) }),
        ),
      )

      const issues = dedupeIssues(result.issues)
      if (issues.length === 0) {
        return
      }

      return yield* report(
        issues,
        new Error(`Configuration validation failed with ${issues.length} issue(s).`),
      )
    }),
).pipe(
  Command.withDescription('Validate manifest resolution and required files for hosts'),
  Command.withExamples(({ commandPath }) => [
    {
      command: Array.join(commandPath, ' '),
      description: 'Validate every host in the manifest',
    },
    {
      command: `${Array.join(commandPath, ' ')} intel-nixos nas`,
      description: 'Validate selected hosts',
    },
  ]),
)

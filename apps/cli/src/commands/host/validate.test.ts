import { expect, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import * as TestConsole from 'effect/testing/TestConsole'

import { validateCommand } from '#/commands/host/validate.ts'
import type { ManifestData } from '#/models/manifest.ts'
import { HostService } from '#/services/host.ts'
import type { HostServiceApi } from '#/services/host.ts'
import { ManifestInvalid, ManifestService, ManifestUnreadable } from '#/services/manifest.ts'
import type { ManifestApi } from '#/services/manifest.ts'
import { WorkspaceNotFound } from '#/services/workspace.ts'
import { CliTestLayer, expectUserError, makeManifestModel, validManifest } from '#/test-support.ts'
import { ValidationOutputSchema } from '#/utils/validate.ts'
import type { ValidationIssue } from '#/utils/validate.ts'

const MANIFEST_PATH = '/repo/config/manifest.json'

const runValidate = Command.runWith(validateCommand, { version: '0.1.0' })

const serviceWith = (
  manifest: ManifestApi['manifest'],
  references: ReadonlyArray<ValidationIssue> = [],
): ManifestApi => ManifestService.of({ manifest, validate: () => Effect.succeed(references) })

const validService = () => serviceWith(makeManifestModel())

const makeHostService = (validate: HostServiceApi['validate']): HostServiceApi =>
  HostService.of({ validate })

const defaultHostService = makeHostService(() => Effect.succeed([]))

const withServices =
  (manifest: ManifestApi, hostService: HostServiceApi) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.provideService(
      Effect.provideService(program, ManifestService, manifest),
      HostService,
      hostService,
    )

const decodeOutput = (text: string) =>
  Schema.decodeEffect(Schema.fromJsonString(ValidationOutputSchema))(text).pipe(Effect.orDie)

it.layer(CliTestLayer, { buildPerTest: true })('host validate command', (it) => {
  it.effect('is silent when every host is valid', () =>
    Effect.gen(function* () {
      yield* withServices(validService(), defaultHostService)(runValidate([]))

      const logs = yield* TestConsole.logLines
      const errors = yield* TestConsole.errorLines
      expect(logs).toHaveLength(0)
      expect(errors).toHaveLength(0)
    }),
  )

  it.effect('validates only the requested hosts', () =>
    Effect.gen(function* () {
      const validated: string[] = []
      const hostService = makeHostService((_, host) =>
        Effect.sync(() => {
          validated.push(host.name)
          return []
        }),
      )

      yield* withServices(validService(), hostService)(runValidate(['intel-nixos', 'm1-mac']))

      expect(validated).toEqual(['intel-nixos', 'm1-mac'])
      const logs = yield* TestConsole.logLines
      expect(logs).toHaveLength(0)
    }),
  )

  it.effect('validates all hosts when none are given', () =>
    Effect.gen(function* () {
      const validated: string[] = []
      const hostService = makeHostService((_, host) =>
        Effect.sync(() => {
          validated.push(host.name)
          return []
        }),
      )

      yield* withServices(validService(), hostService)(runValidate([]))

      expect(validated).toEqual(['intel-nixos', 'm1-mac'])
    }),
  )

  it.effect('deduplicates repeated hosts', () =>
    Effect.gen(function* () {
      const validated: string[] = []
      const hostService = makeHostService((_, host) =>
        Effect.sync(() => {
          validated.push(host.name)
          return []
        }),
      )

      yield* withServices(validService(), hostService)(runValidate(['intel-nixos', 'intel-nixos']))

      expect(validated).toEqual(['intel-nixos'])
    }),
  )

  it.effect('prints reference and host issues as JSON and fails', () =>
    Effect.gen(function* () {
      const references: ValidationIssue[] = [
        {
          code: 'manifest-invalid',
          path: `${MANIFEST_PATH}#users.alice.authorizedUsers[0]`,
          message: "'nobody' is not defined in users",
        },
      ]
      const hostService = makeHostService((_, host) =>
        host.name === 'm1-mac'
          ? Effect.succeed([
              {
                code: 'missing-file' as const,
                host: 'm1-mac',
                path: '/repo/config/hosts/m1-mac/default.nix',
                message: 'required file is missing',
              },
            ])
          : Effect.succeed([]),
      )
      const error = yield* withServices(
        serviceWith(makeManifestModel(), references),
        hostService,
      )(runValidate([])).pipe(Effect.flip)

      expectUserError(error)
      expect(CliError.getUserMessage(error)).toContain(
        'Configuration validation failed with 2 issue(s).',
      )

      const logs = yield* TestConsole.logLines
      expect(logs).toHaveLength(1)
      expect(String(logs[0])).toMatch(/^\{\n  "issues": \[/)

      const output = yield* decodeOutput(String(logs[0]))
      expect(output.issues).toEqual([
        ...references,
        {
          code: 'missing-file',
          host: 'm1-mac',
          path: '/repo/config/hosts/m1-mac/default.nix',
          message: 'required file is missing',
        },
      ])
    }),
  )

  it.effect('reports global reference issues even when a single host is selected', () =>
    Effect.gen(function* () {
      const references: ValidationIssue[] = [
        {
          code: 'manifest-invalid',
          path: `${MANIFEST_PATH}#users.alice.authorizedUsers[0]`,
          message: "'nobody' is not defined in users",
        },
      ]
      const intelNixosIssue: ValidationIssue = {
        code: 'missing-file',
        host: 'intel-nixos',
        path: '/repo/config/hosts/intel-nixos/default.nix',
        message: 'required file is missing',
      }
      const validated: string[] = []
      const hostService = makeHostService((_, host) =>
        Effect.sync(() => {
          validated.push(host.name)
          return host.name === 'intel-nixos' ? [intelNixosIssue] : []
        }),
      )
      const error = yield* withServices(
        serviceWith(makeManifestModel(), references),
        hostService,
      )(runValidate(['intel-nixos'])).pipe(Effect.flip)

      expectUserError(error)
      expect(validated).toEqual(['intel-nixos'])

      const logs = yield* TestConsole.logLines
      const output = yield* decodeOutput(String(logs[0]))
      expect(output.issues).toEqual([...references, intelNixosIssue])
    }),
  )

  it.effect('deduplicates the same missing file across hosts', () =>
    Effect.gen(function* () {
      const hostService = makeHostService((_, host) =>
        Effect.succeed([
          {
            code: 'missing-file' as const,
            host: host.name,
            path: '/repo/config/secrets/users/alice.yaml',
            message: 'required file is missing',
          },
        ]),
      )
      const error = yield* withServices(
        validService(),
        hostService,
      )(runValidate([])).pipe(Effect.flip)

      expectUserError(error)
      expect(CliError.getUserMessage(error)).toBe(
        'Configuration validation failed with 1 issue(s).',
      )

      const logs = yield* TestConsole.logLines
      expect(logs).toHaveLength(1)

      const output = yield* decodeOutput(String(logs[0]))
      expect(output.issues).toEqual([
        {
          code: 'missing-file',
          host: 'intel-nixos',
          path: '/repo/config/secrets/users/alice.yaml',
          message: 'required file is missing',
        },
      ])
    }),
  )

  it.effect('reports an unknown host without calling the host service', () =>
    Effect.gen(function* () {
      const validated: string[] = []
      const hostService = makeHostService((_, host) =>
        Effect.sync(() => {
          validated.push(host.name)
          return []
        }),
      )
      const error = yield* withServices(
        validService(),
        hostService,
      )(runValidate(['sneaky'])).pipe(Effect.flip)

      expectUserError(error)
      expect(validated).toEqual([])

      const logs = yield* TestConsole.logLines
      const output = yield* decodeOutput(String(logs[0]))
      expect(output.issues).toEqual([
        {
          code: 'unknown-host',
          host: 'sneaky',
          message:
            "Host 'sneaky' is not in config/manifest.json. Known hosts: intel-nixos, m1-mac.",
        },
      ])
    }),
  )

  it.effect('reports a constructor-named host as unknown instead of crashing', () =>
    Effect.gen(function* () {
      const validated: string[] = []
      const hostService = makeHostService((_, host) =>
        Effect.sync(() => {
          validated.push(host.name)
          return []
        }),
      )
      const error = yield* withServices(
        validService(),
        hostService,
      )(runValidate(['constructor'])).pipe(Effect.flip)

      expectUserError(error)
      expect(validated).toEqual([])

      const logs = yield* TestConsole.logLines
      const output = yield* decodeOutput(String(logs[0]))
      expect(output.issues).toEqual([
        {
          code: 'unknown-host',
          host: 'constructor',
          message:
            "Host 'constructor' is not in config/manifest.json. Known hosts: intel-nixos, m1-mac.",
        },
      ])
    }),
  )

  it.effect('reports manifest schema issues with a manifest path', () =>
    Effect.gen(function* () {
      const data: ManifestData = { ...validManifest, home: { timeZone: 'Mars/Olympus' } }
      const service = serviceWith(makeManifestModel(data))
      const error = yield* withServices(
        service,
        defaultHostService,
      )(runValidate([])).pipe(Effect.flip)

      expectUserError(error)

      const logs = yield* TestConsole.logLines
      const output = yield* decodeOutput(String(logs[0]))
      expect(output.issues).toHaveLength(1)
      expect(output.issues[0]?.code).toBe('manifest-invalid')
      expect(output.issues[0]?.path).toBe(`${MANIFEST_PATH}#home.timeZone`)
      expect(output.issues[0]?.message).toContain('expected an IANA time zone')
    }),
  )

  it.effect('reports a manifest invalid error without structured issues', () =>
    Effect.gen(function* () {
      const failure = ManifestInvalid.make({
        path: '/repo/config/manifest.json',
        reason: 'boom',
        issues: [],
      })
      const service = ManifestService.of({
        manifest: Effect.fail(failure),
        validate: () => Effect.succeed([]),
      })
      const error = yield* withServices(
        service,
        defaultHostService,
      )(runValidate([])).pipe(Effect.flip)

      expectUserError(error)

      const logs = yield* TestConsole.logLines
      const output = yield* decodeOutput(String(logs[0]))
      expect(output.issues).toEqual([
        { code: 'manifest-invalid', path: MANIFEST_PATH, message: 'boom' },
      ])
    }),
  )

  it.effect('reports an unreadable manifest as JSON', () =>
    Effect.gen(function* () {
      const failure = ManifestUnreadable.make({
        path: '/repo/config/manifest.json',
        cause: new Error('boom'),
      })
      const service = ManifestService.of({
        manifest: Effect.fail(failure),
        validate: () => Effect.succeed([]),
      })
      const error = yield* withServices(
        service,
        defaultHostService,
      )(runValidate([])).pipe(Effect.flip)

      expectUserError(error)

      const logs = yield* TestConsole.logLines
      const output = yield* decodeOutput(String(logs[0]))
      expect(output.issues).toEqual([
        {
          code: 'manifest-unreadable',
          path: '/repo/config/manifest.json',
          message: 'Failed to read the manifest at /repo/config/manifest.json:\n  boom',
        },
      ])
    }),
  )

  it.effect('reports a missing workspace as JSON', () =>
    Effect.gen(function* () {
      const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })
      const service = ManifestService.of({
        manifest: Effect.fail(failure),
        validate: () => Effect.succeed([]),
      })
      const error = yield* withServices(
        service,
        defaultHostService,
      )(runValidate([])).pipe(Effect.flip)

      expectUserError(error)

      const logs = yield* TestConsole.logLines
      const output = yield* decodeOutput(String(logs[0]))
      expect(output.issues).toEqual([
        {
          code: 'workspace-not-found',
          message: 'Failed to resolve the workspace root from /repo:\n  boom',
        },
      ])
    }),
  )
})

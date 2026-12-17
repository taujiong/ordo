import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import { expect, it } from '@effect/vitest'
import * as Array from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as Stdio from 'effect/Stdio'
import * as Terminal from 'effect/Terminal'

import type { SecretLocator } from '#/blueprints/secret.ts'
import { TOFU_STAGES, tofuStageDefinitions } from '#/blueprints/tofu.ts'
import type { TofuStage } from '#/blueprints/tofu.ts'
import type { ManifestData } from '#/models/manifest.ts'
import { CommandExitNonZero, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { ManifestInvalid, ManifestService } from '#/services/manifest.ts'
import type { ManifestApi } from '#/services/manifest.ts'
import {
  MissingSecretsError,
  SecretAccessError,
  SecretConfigError,
  SecretLive,
  SecretService,
} from '#/services/secret.ts'
import type { SecretApi, SecretRequirement } from '#/services/secret.ts'
import { TofuInvocationError, TofuLive, TofuManifestError, TofuService } from '#/services/tofu.ts'
import { WorkspaceNotFound, WorkspaceService } from '#/services/workspace.ts'
import type { WorkspaceApi } from '#/services/workspace.ts'
import {
  darwinHost,
  makeManifest,
  makeRunner,
  makeSecret,
  makeWorkspace,
  nixosHost,
  validManifest,
} from '#/test-support.ts'
import type { RunnerCall } from '#/test-support.ts'

const stageValues = (stage: TofuStage): Readonly<Record<string, string>> =>
  Object.fromEntries(
    tofuStageDefinitions[stage].requiredSecrets.map((key) => [key, `value-${key}`]),
  )

const stageRequirements = (stage: TofuStage): ReadonlyArray<SecretRequirement> =>
  Array.map(tofuStageDefinitions[stage].requiredSecrets, (key) => ({
    locator: { kind: 'tofu', stage },
    key,
  }))

const writableFileSystem = FileSystem.makeNoop({
  exists: () => Effect.succeed(true),
  writeFileString: () => Effect.void,
})

const unusedTerminal = Terminal.make({
  columns: Effect.succeed(80),
  rows: Effect.succeed(24),
  size: Effect.die('unused'),
  readInput: Effect.die('unused'),
  readLine: Effect.die('unused'),
  display: () => Effect.void,
})

const makeTofuLayer = (
  workspace: WorkspaceApi,
  runner: CommandRunnerApi,
  secret: SecretApi,
  fileSystem: FileSystem.FileSystem = writableFileSystem,
  manifest: ManifestApi = makeManifest(),
) =>
  TofuLive.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(WorkspaceService, workspace),
        Layer.succeed(CommandRunner, runner),
        Layer.succeed(SecretService, secret),
        Layer.succeed(ManifestService, manifest),
        Layer.succeed(FileSystem.FileSystem, fileSystem),
        Path.layer,
      ),
    ),
  )

const invokeTofu = (
  workspace: WorkspaceApi,
  runner: CommandRunnerApi,
  secret: SecretApi,
  stage: TofuStage,
  args: ReadonlyArray<string>,
  fileSystem?: FileSystem.FileSystem,
  manifest?: ManifestApi,
) =>
  Effect.gen(function* () {
    const tofuService = yield* TofuService
    yield* tofuService.invokeTofu(stage, args)
  }).pipe(
    // This test layer has no scoped resources, so building it per invocation is safe.
    Effect.provide(makeTofuLayer(workspace, runner, secret, fileSystem, manifest)),
  )

const recordingRunner = (calls: RunnerCall[], events?: string[]) =>
  makeRunner((command, args, options) =>
    Effect.sync(() => {
      events?.push('execute')
      calls.push({ command, args, options })
    }),
  )

const recordingSecret = (
  stage: TofuStage,
  calls: SecretLocator[],
  options: {
    readonly values?: Readonly<Record<string, string>>
    readonly missing?: boolean
    readonly ensureCalls?: Array<ReadonlyArray<SecretRequirement>>
    readonly events?: string[]
    readonly generateConfig?: SecretApi['generateConfig']
  } = {},
) =>
  makeSecret(
    (locator) =>
      Effect.sync(() => {
        options.events?.push('decrypt')
        calls.push(locator)
        return options.values ?? stageValues(stage)
      }),
    (requests) => {
      options.events?.push('ensure')
      options.ensureCalls?.push(requests)

      return options.missing === true
        ? Effect.fail(
            MissingSecretsError.make({
              items: [{ file: `tofu/${stage}.yaml`, key: 'AWS_ACCESS_KEY_ID' }],
            }),
          )
        : Effect.void
    },
    options.generateConfig ??
      Effect.sync(() => {
        options.events?.push('generateConfig')
        return '/repo/config/.sops.yaml'
      }),
  )

it('registers the foundation and platform stages', () => {
  expect(TOFU_STAGES).toEqual(['foundation', 'platform'])
})

it.effect('generates tofu.json before validate', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: 'ordo-tofu-test-' })
      yield* fileSystem.makeDirectory(path.join(root, 'config'), { recursive: true })
      yield* fileSystem.writeFileString(
        path.join(root, 'config/manifest.yaml'),
        'home: { timeZone: UTC }\n',
      )
      yield* fileSystem.writeFileString(path.join(root, 'config/tofu.json'), '{}\n')

      const calls: RunnerCall[] = []
      const events: string[] = []
      const workspace = makeWorkspace(Effect.succeed(root))
      const runner = recordingRunner(calls, events)
      const secret = recordingSecret('foundation', [], { events })

      yield* invokeTofu(workspace, runner, secret, 'foundation', ['validate'], fileSystem)

      const text = yield* fileSystem.readFileString(path.join(root, 'config/tofu.json'))
      const parsed = JSON.parse(text)

      expect(Object.keys(parsed)).toEqual(['network', 'hosts', 'tailscale'])
      expect(parsed).toEqual({
        hosts: { 'intel-nixos': {}, 'm1-mac': {} },
        network: { domain: 'example.com' },
        tailscale: { exitNodes: ['intel-nixos', 'm1-mac'] },
      })
      expect(calls).toHaveLength(1)
      expect(calls[0]).toMatchObject({ command: 'tofu', args: ['validate'] })
      expect(events).toEqual(['generateConfig', 'execute'])
    }),
  ).pipe(
    // NodeFileSystem has no scoped resources, so building it per test is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(Layer.merge(NodeFileSystem.layer, Path.layer)),
  ),
)

it.effect('generates .sops.yaml alongside tofu.json for validate', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: 'ordo-tofu-test-' })
      const configRoot = path.join(root, 'config')
      yield* fileSystem.makeDirectory(configRoot, { recursive: true })
      yield* fileSystem.writeFileString(path.join(configRoot, 'manifest.yaml'), '{}\n')

      const calls: RunnerCall[] = []
      const workspace = makeWorkspace(Effect.succeed(root))
      const runner = recordingRunner(calls)
      const manifest = makeManifest()

      const secretLayer = SecretLive.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(WorkspaceService, workspace),
            Layer.succeed(CommandRunner, runner),
            Layer.succeed(ManifestService, manifest),
            Layer.succeed(FileSystem.FileSystem, fileSystem),
            Path.layer,
            Layer.succeed(Terminal.Terminal, unusedTerminal),
            Stdio.layerTest({}),
          ),
        ),
      )
      const appLayer = TofuLive.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(WorkspaceService, workspace),
            Layer.succeed(CommandRunner, runner),
            Layer.succeed(ManifestService, manifest),
            Layer.succeed(FileSystem.FileSystem, fileSystem),
            Path.layer,
            secretLayer,
          ),
        ),
      )

      yield* Effect.gen(function* () {
        const tofuService = yield* TofuService
        yield* tofuService.invokeTofu('foundation', ['validate'])
      }).pipe(
        // This test layer has no scoped resources, so building it per test is safe.
        // oxlint-disable-next-line effecttsgo/strict-effect-provide
        Effect.provide(appLayer),
      )

      const tofuJson = yield* fileSystem.readFileString(path.join(configRoot, 'tofu.json'))
      expect(JSON.parse(tofuJson)).toEqual({
        hosts: { 'intel-nixos': {}, 'm1-mac': {} },
        network: { domain: 'example.com' },
        tailscale: { exitNodes: ['intel-nixos', 'm1-mac'] },
      })
      const sopsConfig = yield* fileSystem.readFileString(path.join(configRoot, '.sops.yaml'))
      expect(sopsConfig).toBe(`keys:
  - &user_alice age1qyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqs3290gq
creation_rules:
  - path_regex: ^secrets/hosts/intel-nixos.yaml$
    key_groups:
      - age:
          - *user_alice
  - path_regex: ^secrets/hosts/m1-mac.yaml$
    key_groups:
      - age:
          - *user_alice
  - path_regex: ^secrets/tofu/.*\\.yaml$
    key_groups:
      - age:
          - *user_alice
  - path_regex: ^secrets/users/alice.yaml$
    key_groups:
      - age:
          - *user_alice
`)
      expect(calls).toHaveLength(1)
      expect(calls[0]).toMatchObject({ command: 'tofu', args: ['validate'] })
    }),
  ).pipe(
    // NodeFileSystem has no scoped resources, so building it per test is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(Layer.merge(NodeFileSystem.layer, Path.layer)),
  ),
)

it.effect('excludes hosts that do not enable and advertise an exit node', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: 'ordo-tofu-test-' })
      yield* fileSystem.makeDirectory(path.join(root, 'config'), { recursive: true })

      const nixos = nixosHost('alice')
      const darwin = darwinHost('alice')
      const data: ManifestData = {
        ...validManifest,
        hosts: {
          'intel-nixos': {
            ...nixos,
            nixHostConfigurations: {
              ...nixos.nixHostConfigurations,
              custom: {
                ...nixos.nixHostConfigurations.custom,
                tailscale: { enable: true, advertiseExitNode: false },
              },
            },
          },
          'm1-mac': {
            ...darwin,
            nixHostConfigurations: {
              ...darwin.nixHostConfigurations,
              custom: {
                ...darwin.nixHostConfigurations.custom,
                tailscale: { enable: false, advertiseExitNode: true },
              },
            },
          },
        },
      }
      const workspace = makeWorkspace(Effect.succeed(root))
      const runner = recordingRunner([])
      const secret = recordingSecret('foundation', [])

      yield* Effect.gen(function* () {
        const tofuService = yield* TofuService
        yield* tofuService.generateManifest
      }).pipe(
        Effect.provide(makeTofuLayer(workspace, runner, secret, fileSystem, makeManifest(data))),
      )

      const text = yield* fileSystem.readFileString(path.join(root, 'config/tofu.json'))
      expect(JSON.parse(text).tailscale.exitNodes).toEqual([])
    }),
  ).pipe(
    // NodeFileSystem has no scoped resources, so building it per test is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(Layer.merge(NodeFileSystem.layer, Path.layer)),
  ),
)

it.effect('ensures and injects the stage secrets for plan', () => {
  const calls: RunnerCall[] = []
  const secretCalls: SecretLocator[] = []
  const ensureCalls: Array<ReadonlyArray<SecretRequirement>> = []
  const events: string[] = []
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = recordingRunner(calls, events)
  const secret = recordingSecret('foundation', secretCalls, { ensureCalls, events })

  return Effect.gen(function* () {
    yield* invokeTofu(workspace, runner, secret, 'foundation', ['plan'])

    expect(ensureCalls).toEqual([stageRequirements('foundation')])
    expect(secretCalls).toEqual([{ kind: 'tofu', stage: 'foundation' }])
    expect(events).toEqual(['generateConfig', 'ensure', 'decrypt', 'execute'])
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      command: 'tofu',
      args: ['plan'],
      options: {
        cwd: '/repo/opentofu/foundation',
        env: stageValues('foundation'),
        extendEnv: true,
        stdin: 'inherit',
        stdout: 'inherit',
        stderr: 'inherit',
      },
    })
  })
})

it.effect('injects the secret file of the invoked stage', () => {
  const calls: RunnerCall[] = []
  const secretCalls: SecretLocator[] = []
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = recordingRunner(calls)
  const secret = recordingSecret('platform', secretCalls)

  return Effect.gen(function* () {
    yield* invokeTofu(workspace, runner, secret, 'platform', ['apply'])

    expect(secretCalls).toEqual([{ kind: 'tofu', stage: 'platform' }])
    expect(calls[0]?.options?.cwd).toBe('/repo/opentofu/platform')
  })
})

for (const [args, generates] of [
  [['validate'], true],
  [['fmt'], false],
  [['version'], false],
  [['init', '-input=false', '-backend=false'], true],
  [['--help'], false],
  [[], false],
] as const) {
  it.effect(`handles no secrets for "${args.join(' ')}"`, () => {
    const calls: RunnerCall[] = []
    const secretCalls: SecretLocator[] = []
    const events: string[] = []
    const workspace = makeWorkspace(Effect.succeed('/repo'))
    const runner = recordingRunner(calls, events)
    const secret = recordingSecret('foundation', secretCalls, { events })

    return Effect.gen(function* () {
      yield* invokeTofu(workspace, runner, secret, 'foundation', args)

      expect(secretCalls).toEqual([])
      expect(calls).toHaveLength(1)
      expect(calls[0]?.options?.env).toBeUndefined()
      expect(calls[0]?.options?.extendEnv).toBeUndefined()
      expect(events).toEqual(generates ? ['generateConfig', 'execute'] : ['execute'])
    })
  })
}

for (const command of ['apply', 'destroy', 'init', 'state', 'output'] as const) {
  it.effect(`checks secrets before ${command}`, () => {
    const calls: RunnerCall[] = []
    const secretCalls: SecretLocator[] = []
    const workspace = makeWorkspace(Effect.succeed('/repo'))
    const runner = recordingRunner(calls)
    const secret = recordingSecret('foundation', secretCalls, { missing: true })

    return Effect.gen(function* () {
      const error = yield* invokeTofu(workspace, runner, secret, 'foundation', [command]).pipe(
        Effect.flip,
      )

      expect(error._tag).toBe('TofuInvocationError')
      expect(error).toBeInstanceOf(TofuInvocationError)
      if (error._tag !== 'TofuInvocationError') return
      expect(error.stage).toBe('foundation')
      expect(error.cause).toMatchObject({ _tag: 'MissingSecretsError' })
      expect(secretCalls).toEqual([])
      expect(calls).toEqual([])
    })
  })
}

it.effect('wraps a workspace resolution failure', () => {
  const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })
  const workspace = Effect.fail(failure).pipe(makeWorkspace)
  const runner = makeRunner(() => Effect.die('unused'))
  const secret = makeSecret(() => Effect.die('unused'))

  return Effect.gen(function* () {
    const error = yield* invokeTofu(workspace, runner, secret, 'foundation', ['plan']).pipe(
      Effect.flip,
    )

    expect(error._tag).toBe('TofuInvocationError')
    expect(error).toBeInstanceOf(TofuInvocationError)
    if (error._tag !== 'TofuInvocationError') return
    expect(error.stage).toBe('foundation')
    expect(error.cause).toBe(failure)
    expect(error.message).toContain('Failed to run OpenTofu for the foundation stage')
    expect(error.message).toContain('Failed to resolve the workspace root')
  })
})

it.effect('wraps a tofu.json generation failure for validate', () => {
  const failure = ManifestInvalid.make({
    path: '/repo/config/manifest.yaml',
    reason: 'invalid',
  })
  const manifest = ManifestService.of({ resolveManifest: Effect.fail(failure) })
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = recordingRunner([])
  const secret = recordingSecret('foundation', [])
  const fileSystem = FileSystem.makeNoop({ exists: () => Effect.succeed(true) })

  return Effect.gen(function* () {
    const error = yield* invokeTofu(
      workspace,
      runner,
      secret,
      'foundation',
      ['validate'],
      fileSystem,
      manifest,
    ).pipe(Effect.flip)

    expect(error).toBeInstanceOf(TofuInvocationError)
    if (error._tag !== 'TofuInvocationError') return
    expect(error.cause).toBeInstanceOf(TofuManifestError)
    expect(error.message).toContain('Failed to run OpenTofu for the foundation stage')
    expect(error.message).toContain('The OpenTofu manifest could not be generated')
    expect(error.message).toContain('invalid')
  })
})

it.effect('wraps a sops configuration generation failure for validate', () => {
  const failure = SecretConfigError.make({ cause: new Error('bad manifest') })
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = recordingRunner([])
  const secret = makeSecret(
    () => Effect.die('unused'),
    () => Effect.die('unused'),
    Effect.fail(failure),
  )

  return Effect.gen(function* () {
    const error = yield* invokeTofu(workspace, runner, secret, 'foundation', ['validate']).pipe(
      Effect.flip,
    )

    expect(error).toBeInstanceOf(TofuInvocationError)
    if (error._tag !== 'TofuInvocationError') return
    expect(error.cause).toBe(failure)
    expect(error.message).toContain('Failed to run OpenTofu for the foundation stage')
    expect(error.message).toContain('The sops configuration could not be generated')
  })
})

it.effect('skips tofu.json and sops config generation for a guest init without a manifest', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: 'ordo-tofu-test-' })
      yield* fileSystem.makeDirectory(path.join(root, 'config'), { recursive: true })
      const calls: RunnerCall[] = []
      const events: string[] = []
      const workspace = makeWorkspace(Effect.succeed(root))
      const runner = recordingRunner(calls, events)
      const secret = recordingSecret('foundation', [], { events })
      const manifest = ManifestService.of({
        resolveManifest: Effect.die('the manifest must not be read'),
      })

      yield* invokeTofu(
        workspace,
        runner,
        secret,
        'foundation',
        ['init', '-input=false', '-backend=false'],
        fileSystem,
        manifest,
      )

      expect(events).toEqual(['execute'])
      expect(calls).toHaveLength(1)
      expect(calls[0]).toMatchObject({
        command: 'tofu',
        args: ['init', '-input=false', '-backend=false'],
      })
      const tofuJsonExists = yield* fileSystem.exists(path.join(root, 'config/tofu.json'))
      const sopsConfigExists = yield* fileSystem.exists(path.join(root, 'config/.sops.yaml'))
      expect(tofuJsonExists).toBe(false)
      expect(sopsConfigExists).toBe(false)
    }),
  ).pipe(
    // NodeFileSystem has no scoped resources, so building it per test is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(Layer.merge(NodeFileSystem.layer, Path.layer)),
  ),
)

it.effect('wraps a failed tofu invocation', () => {
  const failure = CommandExitNonZero.make({ command: 'tofu plan', exitCode: 2 })
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = makeRunner(() => Effect.fail(failure))
  const secret = recordingSecret('foundation', [])

  return Effect.gen(function* () {
    const error = yield* invokeTofu(workspace, runner, secret, 'foundation', ['plan']).pipe(
      Effect.flip,
    )

    expect(error._tag).toBe('TofuInvocationError')
    expect(error).toBeInstanceOf(TofuInvocationError)
    if (error._tag !== 'TofuInvocationError') return
    expect(error.stage).toBe('foundation')
    expect(error.cause).toBe(failure)
    expect(error.message).toContain('Command (tofu plan) exited with code 2')
  })
})

it.effect('wraps a failed secret decryption', () => {
  const cause = CommandExitNonZero.make({
    command: 'sops --config /repo/config/.sops.yaml decrypt',
    exitCode: 1,
    stderr: 'no identity matched',
  })
  const failure = SecretAccessError.make({ file: 'tofu/foundation.yaml', cause })
  const workspace = makeWorkspace(Effect.succeed('/repo'))
  const runner = makeRunner(() => Effect.die('unused'))
  const secret = makeSecret(() => Effect.fail(failure))

  return Effect.gen(function* () {
    const error = yield* invokeTofu(workspace, runner, secret, 'foundation', ['plan']).pipe(
      Effect.flip,
    )

    expect(error._tag).toBe('TofuInvocationError')
    expect(error).toBeInstanceOf(TofuInvocationError)
    if (error._tag !== 'TofuInvocationError') return
    expect(error.stage).toBe('foundation')
    expect(error.cause).toBe(failure)
    expect(error.message).toContain('Failed to access the sops secrets in tofu/foundation.yaml')
    expect(error.message).toContain('no identity matched')
  })
})

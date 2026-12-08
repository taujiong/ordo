import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Stdio from 'effect/Stdio'
import * as Terminal from 'effect/Terminal'

import type { Host } from '#/models/host.ts'
import { Manifest } from '#/models/manifest.ts'
import type { User } from '#/models/user.ts'
import { CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { Secret } from '#/services/secret.ts'
import type { SecretApi } from '#/services/secret.ts'
import { Workspace } from '#/services/workspace.ts'
import { makeRunnerRun, makeWorkspace, scriptedTerminal, validManifest } from '#/test-support.ts'
import { ensureHostSecrets, ensureSecrets } from '#/utils/secret-ensure.ts'
import type { SecretEnsureEntry } from '#/utils/secret-ensure.ts'

interface SetCall {
  readonly id: string
  readonly values: Readonly<Record<string, string>>
}

interface State {
  readonly store: Map<string, Readonly<Record<string, string>>>
  readonly setCalls: SetCall[]
  readonly decryptCalls: string[]
  readonly secret: SecretApi
  readonly fs: FileSystem.FileSystem
}

const unavailableTerminal = Terminal.make({
  columns: Effect.succeed(80),
  rows: Effect.succeed(24),
  size: Effect.die('unused'),
  readInput: Effect.die('unused'),
  readLine: Effect.die('unused'),
  display: () => Effect.void,
})

const makeState = (
  initial: Readonly<Record<string, Readonly<Record<string, string>>>> = {},
  options: { readonly applyWrites?: boolean } = {},
): State => {
  const store = new Map(Object.entries(initial))
  const setCalls: SetCall[] = []
  const decryptCalls: string[] = []
  const applyWrites = options.applyWrites ?? true

  const secret = Secret.of({
    decrypt: (options) =>
      Effect.sync(() => {
        decryptCalls.push(options.id)
        return store.get(`/repo/config/secrets/${options.id}`) ?? {}
      }),
    set: ({ id, values }) =>
      Effect.sync(() => {
        setCalls.push({ id, values })

        if (applyWrites) {
          const path = `/repo/config/secrets/${id}`
          store.set(path, { ...store.get(path), ...values })
        }
      }),
  })

  const fs = FileSystem.makeNoop({
    exists: (path) => Effect.succeed(store.has(path)),
  })

  return { store, setCalls, decryptCalls, secret, fs }
}

const provideEnsureServices =
  (
    state: State,
    options: {
      readonly interactive: boolean
      readonly terminal?: Terminal.Terminal
      readonly runner?: CommandRunnerApi
    },
  ) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    program.pipe(
      Effect.provideService(Secret, state.secret),
      Effect.provideService(Workspace, makeWorkspace(Effect.succeed('/repo'))),
      Effect.provideService(
        CommandRunner,
        options.runner ?? makeRunnerRun(() => Effect.die('the command runner must not run')),
      ),
      Effect.provideService(FileSystem.FileSystem, state.fs),
      Effect.provideService(Terminal.Terminal, options.terminal ?? unavailableTerminal),
      Effect.provide(
        Layer.mergeAll(
          Path.layer,
          Stdio.layerTest({ stdinIsTerminal: Effect.succeed(options.interactive) }),
        ),
      ),
    )

const runEnsure = (
  state: State,
  entries: ReadonlyArray<SecretEnsureEntry>,
  options: { readonly interactive: boolean; readonly terminal?: Terminal.Terminal },
) => ensureSecrets(entries).pipe(provideEnsureServices(state, options))

const loadFixtures = () =>
  Effect.gen(function* () {
    const manifest = yield* Manifest.fromUnknown(validManifest)
    const host = Option.getOrThrow(manifest.resolveHost('intel-nixos'))
    const user = Option.getOrThrow(manifest.resolveUser('alice'))
    return { host, user }
  })

const hostEntry = (host: Host, file: string, key: string): SecretEnsureEntry => ({
  requirement: { file, key },
  context: { kind: 'host', host },
})

const userEntry = (user: User, file: string, key: string): SecretEnsureEntry => ({
  requirement: { file, key },
  context: { kind: 'user', user },
})

const tofuEntry = (
  stage: 'foundation' | 'platform',
  file: string,
  key: string,
): SecretEnsureEntry => ({
  requirement: { file, key },
  context: { kind: 'tofu', stage },
})

const HOST_FILE = 'hosts/intel-nixos.yaml'

it.effect('reports missing and empty values with descriptions when non-interactive', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeState({
      '/repo/config/secrets/hosts/intel-nixos.yaml': {
        smtp_password: '',
        unrelated: 'kept',
      },
    })

    const error = yield* runEnsure(
      state,
      [
        hostEntry(host, HOST_FILE, 'smtp_password'),
        hostEntry(host, HOST_FILE, 'github_authentication_only_token'),
        hostEntry(host, HOST_FILE, 'smtp_password'),
      ],
      { interactive: false },
    ).pipe(Effect.flip)

    expect(error._tag).toBe('MissingSecretsError')
    if (error._tag !== 'MissingSecretsError') return
    expect(error.reason).toBe('non-interactive')
    expect(error.items).toEqual([
      { file: HOST_FILE, key: 'smtp_password', description: 'SMTP password' },
      {
        file: HOST_FILE,
        key: 'github_authentication_only_token',
        description: 'GitHub authentication-only token',
      },
    ])
    expect(error.message).toContain(`${HOST_FILE}: smtp_password`)
    expect(error.message).toContain('Run interactively')
    expect(state.setCalls).toEqual([])
  }),
)

it.effect('returns without writing when every required value is present', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeState({
      '/repo/config/secrets/hosts/intel-nixos.yaml': { smtp_password: 'present' },
    })

    yield* runEnsure(state, [hostEntry(host, HOST_FILE, 'smtp_password')], {
      interactive: false,
    })

    expect(state.setCalls).toEqual([])
  }),
)

it.effect('fails on an unregistered key before prompting or writing', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeState()

    const error = yield* runEnsure(state, [hostEntry(host, HOST_FILE, 'UNKNOWN_KEY')], {
      interactive: true,
    }).pipe(Effect.flip)

    expect(error._tag).toBe('MissingSecretsError')
    if (error._tag !== 'MissingSecretsError') return
    expect(error.reason).toBe('unregistered')
    expect(error.items).toEqual([{ file: HOST_FILE, key: 'UNKNOWN_KEY' }])
    expect(error.message).toContain('blueprints/secret.ts')
    expect(state.setCalls).toEqual([])
  }),
)

it.effect('generates a missing host secret interactively', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeState()
    const terminal = yield* scriptedTerminal(['hunter2'])

    yield* runEnsure(state, [hostEntry(host, HOST_FILE, 'smtp_password')], {
      interactive: true,
      terminal,
    })

    expect(state.setCalls).toEqual([{ id: HOST_FILE, values: { smtp_password: 'hunter2' } }])
    expect(state.store.get('/repo/config/secrets/hosts/intel-nixos.yaml')).toEqual({
      smtp_password: 'hunter2',
    })
  }),
)

it.effect('generates a missing user secret in an existing file', () =>
  Effect.gen(function* () {
    const { user } = yield* loadFixtures()
    const state = makeState({
      '/repo/config/secrets/users/alice.yaml': { present: 'kept' },
    })
    const terminal = yield* scriptedTerminal(['gh-token'])

    yield* runEnsure(
      state,
      [userEntry(user, 'users/alice.yaml', 'github_authentication_only_token')],
      { interactive: true, terminal },
    )

    expect(state.setCalls).toEqual([
      {
        id: 'users/alice.yaml',
        values: { github_authentication_only_token: 'gh-token' },
      },
    ])
    expect(state.store.get('/repo/config/secrets/users/alice.yaml')).toEqual({
      present: 'kept',
      github_authentication_only_token: 'gh-token',
    })
  }),
)

it.effect('generates a missing stage secret', () =>
  Effect.gen(function* () {
    const state = makeState()
    const terminal = yield* scriptedTerminal(['access-key'])

    yield* runEnsure(
      state,
      [tofuEntry('foundation', 'tofu/foundation.yaml', 'AWS_ACCESS_KEY_ID')],
      { interactive: true, terminal },
    )

    expect(state.setCalls).toEqual([
      { id: 'tofu/foundation.yaml', values: { AWS_ACCESS_KEY_ID: 'access-key' } },
    ])
  }),
)

it.effect('writes each affected file in file order', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeState()
    const terminal = yield* scriptedTerminal(['smtp-password', 'smtp-password'])

    yield* runEnsure(
      state,
      [
        hostEntry(host, 'tofu/foundation.yaml', 'smtp_password'),
        hostEntry(host, HOST_FILE, 'smtp_password'),
      ],
      { interactive: true, terminal },
    )

    expect(state.setCalls).toEqual([
      { id: HOST_FILE, values: { smtp_password: 'smtp-password' } },
      { id: 'tofu/foundation.yaml', values: { smtp_password: 'smtp-password' } },
    ])
  }),
)

it.effect('verifies only the files it wrote', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeState({
      '/repo/config/secrets/hosts/intel-nixos.yaml': { smtp_password: 'present' },
    })
    const terminal = yield* scriptedTerminal(['new-password'])

    yield* runEnsure(
      state,
      [
        hostEntry(host, HOST_FILE, 'smtp_password'),
        hostEntry(host, 'tofu/foundation.yaml', 'smtp_password'),
      ],
      { interactive: true, terminal },
    )

    expect(state.setCalls).toEqual([
      { id: 'tofu/foundation.yaml', values: { smtp_password: 'new-password' } },
    ])
    expect(state.decryptCalls).toEqual([HOST_FILE, 'tofu/foundation.yaml'])
  }),
)

it.effect('composes host and user discovery for ensureHostSecrets', () =>
  Effect.gen(function* () {
    const { host, user } = yield* loadFixtures()
    const state = makeState()
    const terminal = yield* scriptedTerminal(['smtp-password', 'gh-token'])
    const runner = makeRunnerRun((_command, args) =>
      Effect.sync(() => {
        const discovery = (args[3] ?? '').includes('home-manager')
          ? [
              {
                key: 'github_authentication_only_token',
                file: '/nix/store/hash/config/secrets/users/alice.yaml',
              },
            ]
          : [
              {
                key: 'smtp_password',
                file: '/nix/store/hash/config/secrets/hosts/intel-nixos.yaml',
              },
            ]

        return { exitCode: 0, stdout: JSON.stringify(discovery), stderr: '' }
      }),
    )

    yield* ensureHostSecrets(host, user).pipe(
      provideEnsureServices(state, { interactive: true, terminal, runner }),
    )

    expect(state.setCalls).toEqual([
      { id: HOST_FILE, values: { smtp_password: 'smtp-password' } },
      {
        id: 'users/alice.yaml',
        values: { github_authentication_only_token: 'gh-token' },
      },
    ])
  }),
)

it.effect('writes nothing when a prompt is cancelled', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeState()
    const terminal = yield* scriptedTerminal([], { endQueue: true })

    const error = yield* runEnsure(state, [hostEntry(host, HOST_FILE, 'smtp_password')], {
      interactive: true,
      terminal,
    }).pipe(Effect.flip)

    expect(error._tag).toBe('QuitError')
    expect(state.setCalls).toEqual([])
  }),
)

it.effect('reports a verification failure when a write does not persist', () =>
  Effect.gen(function* () {
    const { host } = yield* loadFixtures()
    const state = makeState({}, { applyWrites: false })
    const terminal = yield* scriptedTerminal(['hunter2'])

    const error = yield* runEnsure(state, [hostEntry(host, HOST_FILE, 'smtp_password')], {
      interactive: true,
      terminal,
    }).pipe(Effect.flip)

    expect(error._tag).toBe('MissingSecretsError')
    if (error._tag !== 'MissingSecretsError') return
    expect(error.reason).toBe('verification')
    expect(error.items).toEqual([
      { file: HOST_FILE, key: 'smtp_password', description: 'SMTP password' },
    ])
    expect(error.message).toContain('still missing')
    expect(error.message).not.toContain('hunter2')
    expect(state.setCalls).toEqual([{ id: HOST_FILE, values: { smtp_password: 'hunter2' } }])
  }),
)

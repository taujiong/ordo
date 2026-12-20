import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'

import type { SecretBinding, SecretLocator } from '#/blueprints/secret.ts'
import { CommandRunError, CommandRunner } from '#/services/command-runner.ts'
import type { CommandRunnerApi } from '#/services/command-runner.ts'
import { PromptError, PromptService } from '#/services/prompt.ts'
import type { PromptApi, PromptTextOptions } from '#/services/prompt.ts'
import {
  SecretAccessError,
  SecretLive,
  SecretParseError,
  SecretService,
} from '#/services/secret.ts'
import { SecretStore } from '#/services/secret-store.ts'
import type { SecretStoreApi, SecretStoreError } from '#/services/secret-store.ts'
import { makeRunnerRun } from '#/test-support.ts'

const hostLocator: SecretLocator = { kind: 'host', key: 'intel-nixos' }
const userLocator: SecretLocator = { kind: 'user', key: 'alice' }
const foundationLocator: SecretLocator = { kind: 'tofu', key: 'foundation' }

const HOST_FILE = 'hosts/intel-nixos.yaml'
const USER_FILE = 'users/alice.yaml'
const TOFU_FILE = 'tofu/foundation.yaml'

const locationOf = (locator: SecretLocator): string =>
  locator.kind === 'host'
    ? `hosts/${locator.key}.yaml`
    : locator.kind === 'user'
      ? `users/${locator.key}.yaml`
      : `tofu/${locator.key}.yaml`

const binding = (
  locator: SecretLocator,
  secret: string,
  key: string = secret,
): SecretBinding<string> => ({ locator, secret, key })

interface StoreState {
  readonly files: Map<string, Record<string, string>>
  readonly reads: string[]
  readonly writes: Array<{
    readonly locator: SecretLocator
    readonly values: Record<string, string>
  }>
  readonly existsCalls: string[]
  readonly applyWrites: boolean
  readonly failExists?: SecretAccessError | undefined
  readonly failRead?: SecretStoreError | undefined
  readonly failWrite?: SecretAccessError | undefined
}

const makeStoreState = (
  initial: Readonly<Record<string, Readonly<Record<string, string>>>> = {},
  options: {
    readonly applyWrites?: boolean
    readonly failExists?: SecretAccessError
    readonly failRead?: SecretStoreError
    readonly failWrite?: SecretAccessError
  } = {},
): StoreState => ({
  files: new Map(
    Object.entries(initial).map(([location, values]) => [location, { ...values }]),
  ),
  reads: [],
  writes: [],
  existsCalls: [],
  applyWrites: options.applyWrites ?? true,
  failExists: options.failExists,
  failRead: options.failRead,
  failWrite: options.failWrite,
})

const makeStore = (state: StoreState): SecretStoreApi => ({
  location: locationOf,
  exists: (locator) => {
    const location = locationOf(locator)
    state.existsCalls.push(location)
    return state.failExists === undefined
      ? Effect.succeed(state.files.has(location))
      : Effect.fail(state.failExists)
  },
  read: (locator) => {
    const location = locationOf(locator)
    state.reads.push(location)
    if (state.failRead !== undefined) {
      return Effect.fail(state.failRead)
    }
    const values = state.files.get(location)
    return Effect.succeed(values === undefined ? {} : { ...values })
  },
  write: (locator, values) => {
    const location = locationOf(locator)
    state.writes.push({ locator, values: { ...values } })
    if (state.failWrite !== undefined) {
      return Effect.fail(state.failWrite)
    }
    if (!state.applyWrites) {
      return Effect.void
    }
    const current = state.files.get(location) ?? {}
    state.files.set(location, { ...current, ...values })
    return Effect.void
  },
})

const makePrompt = (
  interactive: boolean,
  text: PromptApi['text'] = () => Effect.die('the prompt must not run'),
  calls?: Array<PromptTextOptions>,
): PromptApi => ({
  isInteractive: Effect.succeed(interactive),
  text: (options) => {
    calls?.push(options)
    return text(options)
  },
})

const promptWithValues = (
  values: ReadonlyArray<string>,
  calls: Array<PromptTextOptions> = [],
): PromptApi => {
  let index = 0
  return makePrompt(
    true,
    () => {
      const value = values[index]
      index += 1
      return value === undefined
        ? Effect.fail(PromptError.make({ cause: new Error('Operation cancelled') }))
        : Effect.succeed(value)
    },
    calls,
  )
}

const provideSecret =
  (store: SecretStoreApi, prompt: PromptApi, runner?: CommandRunnerApi) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    program.pipe(
      // This test layer has no scoped resources, so building it per invocation is safe.
      // oxlint-disable-next-line effecttsgo/strict-effect-provide
      Effect.provide(
        SecretLive.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(SecretStore, store),
              Layer.succeed(PromptService, prompt),
              Layer.succeed(
                CommandRunner,
                runner ?? makeRunnerRun(() => Effect.die('the command runner must not run')),
              ),
            ),
          ),
        ),
      ),
    )

const runEnsure = (
  state: StoreState,
  prompt: PromptApi,
  bindings: ReadonlyArray<SecretBinding<string>>,
  runner?: CommandRunnerApi,
) =>
  Effect.gen(function* () {
    const secretService = yield* SecretService
    yield* secretService.ensure(bindings)
  }).pipe(provideSecret(makeStore(state), prompt, runner))

const readSecret = (state: StoreState, locator: SecretLocator) =>
  Effect.gen(function* () {
    const secretService = yield* SecretService
    return yield* secretService.read(locator)
  }).pipe(provideSecret(makeStore(state), makePrompt(false)))

it.effect('reads secrets from the store', () =>
  Effect.gen(function* () {
    const state = makeStoreState({ [HOST_FILE]: { smtp_password: 'present' } })
    const secrets = yield* readSecret(state, hostLocator)

    expect(secrets).toEqual({ smtp_password: 'present' })
    expect(state.reads).toEqual([HOST_FILE])
  }),
)

it.effect('reports missing and empty values with descriptions when non-interactive', () =>
  Effect.gen(function* () {
    const state = makeStoreState({
      [HOST_FILE]: { smtp_password: '', unrelated: 'kept' },
    })

    const error = yield* runEnsure(
      state,
      makePrompt(false),
      [
        binding(hostLocator, 'smtp_password'),
        binding(hostLocator, 'github_authentication_only_token'),
        binding(hostLocator, 'smtp_password'),
      ],
    ).pipe(Effect.flip)

    expect(error._tag).toBe('MissingSecretsError')
    if (error._tag !== 'MissingSecretsError') return
    expect(error.items).toEqual([
      { location: HOST_FILE, key: 'smtp_password', description: 'SMTP password' },
      {
        location: HOST_FILE,
        key: 'github_authentication_only_token',
        description: 'GitHub authentication-only token',
      },
    ])
    expect(error.message).toContain(`${HOST_FILE}: smtp_password`)
    expect(error.message).toContain('Run interactively')
    expect(state.writes).toEqual([])
  }),
)

it.effect('returns without writing when every required value is present', () =>
  Effect.gen(function* () {
    const state = makeStoreState({
      [HOST_FILE]: { smtp_password: 'present' },
    })

    yield* runEnsure(state, makePrompt(false), [binding(hostLocator, 'smtp_password')])

    expect(state.writes).toEqual([])
    expect(state.files.get(HOST_FILE)).toEqual({ smtp_password: 'present' })
  }),
)

it.effect('treats an unregistered key as a defect before prompting or writing', () =>
  Effect.gen(function* () {
    const state = makeStoreState()
    const defect = yield* runEnsure(
      state,
      makePrompt(true),
      [binding(hostLocator, 'UNKNOWN_KEY')],
    ).pipe(Effect.catchDefect(Effect.succeed))

    expect(defect).toBeInstanceOf(Error)
    if (!(defect instanceof Error)) return
    expect(defect.message).toContain(`${HOST_FILE}: UNKNOWN_KEY`)
    expect(defect.message).toContain('blueprints/secret.ts')
    expect(state.writes).toEqual([])
    expect(state.files.size).toBe(0)
  }),
)

it.effect('generates a missing host secret interactively', () =>
  Effect.gen(function* () {
    const state = makeStoreState()
    const calls: PromptTextOptions[] = []
    const prompt = promptWithValues(['hunter2'], calls)

    yield* runEnsure(state, prompt, [binding(hostLocator, 'smtp_password')])

    expect(state.writes).toEqual([
      { locator: hostLocator, values: { smtp_password: 'hunter2' } },
    ])
    expect(state.files.get(HOST_FILE)).toEqual({ smtp_password: 'hunter2' })
    expect(state.reads).toEqual([HOST_FILE])
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      message: 'SMTP password for host intel-nixos',
      redact: true,
    })
  }),
)

it.effect('generates a missing user secret in an existing file', () =>
  Effect.gen(function* () {
    const state = makeStoreState({
      [USER_FILE]: { present: 'kept' },
    })
    const calls: PromptTextOptions[] = []

    yield* runEnsure(
      state,
      promptWithValues(['gh-token'], calls),
      [binding(userLocator, 'github_authentication_only_token')],
    )

    expect(state.writes).toEqual([
      {
        locator: userLocator,
        values: { github_authentication_only_token: 'gh-token' },
      },
    ])
    expect(state.files.get(USER_FILE)).toEqual({
      present: 'kept',
      github_authentication_only_token: 'gh-token',
    })
    expect(calls[0]?.message).toBe(
      'GitHub authentication-only token for user alice',
    )
  }),
)

it.effect('generates a missing stage secret under the consumer key', () =>
  Effect.gen(function* () {
    const state = makeStoreState()
    const calls: PromptTextOptions[] = []

    yield* runEnsure(
      state,
      promptWithValues(['cf-token'], calls),
      [binding(foundationLocator, 'cloudflare_api_token', 'CLOUDFLARE_API_TOKEN')],
    )

    expect(state.writes).toEqual([
      {
        locator: foundationLocator,
        values: { CLOUDFLARE_API_TOKEN: 'cf-token' },
      },
    ])
    expect(state.files.get(TOFU_FILE)).toEqual({ CLOUDFLARE_API_TOKEN: 'cf-token' })
    expect(calls[0]?.message).toBe(
      'Cloudflare API token for the foundation stage',
    )
  }),
)

it.effect('writes each affected location in location order', () =>
  Effect.gen(function* () {
    const state = makeStoreState()
    const calls: PromptTextOptions[] = []

    yield* runEnsure(
      state,
      promptWithValues(['host-password', 'tofu-password'], calls),
      [
        binding(foundationLocator, 'smtp_password'),
        binding(hostLocator, 'smtp_password'),
      ],
    )

    expect(calls.map((call) => call.message)).toEqual([
      'SMTP password for host intel-nixos',
      'SMTP password for the foundation stage',
    ])
    expect(state.writes.map((write) => locationOf(write.locator))).toEqual([
      HOST_FILE,
      TOFU_FILE,
    ])
    expect(state.files.get(HOST_FILE)).toEqual({ smtp_password: 'host-password' })
    expect(state.files.get(TOFU_FILE)).toEqual({ smtp_password: 'tofu-password' })
  }),
)

it.effect('verifies only the locations it wrote', () =>
  Effect.gen(function* () {
    const state = makeStoreState({
      [HOST_FILE]: { smtp_password: 'present' },
    })

    yield* runEnsure(
      state,
      promptWithValues(['new-password']),
      [
        binding(hostLocator, 'smtp_password'),
        binding(foundationLocator, 'smtp_password'),
      ],
    )

    expect(state.writes.map((write) => locationOf(write.locator))).toEqual([TOFU_FILE])
    expect(state.reads).toEqual([HOST_FILE, TOFU_FILE])
  }),
)

it.effect('generates every value before writing when a prompt is cancelled', () =>
  Effect.gen(function* () {
    const state = makeStoreState()
    const error = yield* runEnsure(
      state,
      promptWithValues(['host-password']),
      [
        binding(hostLocator, 'smtp_password'),
        binding(foundationLocator, 'smtp_password'),
      ],
    ).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.location).toBe(TOFU_FILE)
    expect(error.cause).toMatchObject({ _tag: 'PromptError' })
    expect(error.message).toContain(`Failed to access the secrets at ${TOFU_FILE}`)
    expect(state.writes).toEqual([])
    expect(state.files.size).toBe(0)
  }),
)

it.effect('treats a failed post-write verification as a defect', () =>
  Effect.gen(function* () {
    const state = makeStoreState({}, { applyWrites: false })
    const defect = yield* runEnsure(
      state,
      promptWithValues(['hunter2']),
      [binding(hostLocator, 'smtp_password')],
    ).pipe(Effect.catchDefect(Effect.succeed))

    expect(defect).toBeInstanceOf(Error)
    if (!(defect instanceof Error)) return
    expect(defect.message).toContain(`${HOST_FILE}: smtp_password`)
    expect(defect.message).toContain('still missing')
    expect(defect.message).not.toContain('hunter2')
    expect(state.writes).toHaveLength(1)
  }),
)

it.effect('wraps a failed secret read', () =>
  Effect.gen(function* () {
    const failure = SecretAccessError.make({
      location: HOST_FILE,
      cause: new Error('read failed'),
    })
    const state = makeStoreState(
      { [HOST_FILE]: { smtp_password: 'present' } },
      { failRead: failure },
    )

    const error = yield* runEnsure(
      state,
      makePrompt(false),
      [binding(hostLocator, 'smtp_password')],
    ).pipe(Effect.flip)

    expect(error).toBe(failure)
    expect(state.writes).toEqual([])
  }),
)

it.effect('wraps a failed generator command', () =>
  Effect.gen(function* () {
    const state = makeStoreState()
    const failure = CommandRunError.make({
      command: 'nix shell nixpkgs#libargon2',
      cause: new Error('spawn failed'),
    })
    const runner = makeRunnerRun(() => Effect.fail(failure))

    const error = yield* runEnsure(
      state,
      promptWithValues(['password123']),
      [binding(hostLocator, 'vaultwarden_admin_token')],
      runner,
    ).pipe(Effect.flip)

    expect(error._tag).toBe('SecretAccessError')
    if (error._tag !== 'SecretAccessError') return
    expect(error.location).toBe(HOST_FILE)
    expect(error.cause).toBe(failure)
    expect(state.writes).toEqual([])
    expect(state.files.size).toBe(0)
  }),
)

it.effect('propagates a failed store write', () =>
  Effect.gen(function* () {
    const failure = SecretAccessError.make({
      location: HOST_FILE,
      cause: new Error('write failed'),
    })
    const state = makeStoreState({}, { failWrite: failure })

    const error = yield* runEnsure(
      state,
      promptWithValues(['hunter2']),
      [binding(hostLocator, 'smtp_password')],
    ).pipe(Effect.flip)

    expect(error).toBe(failure)
    expect(state.writes).toHaveLength(1)
    expect(state.files.size).toBe(0)
  }),
)

it.effect('propagates a failed store existence check', () =>
  Effect.gen(function* () {
    const failure = SecretAccessError.make({
      location: HOST_FILE,
      cause: new Error('stat failed'),
    })
    const state = makeStoreState({}, { failExists: failure })

    const error = yield* runEnsure(
      state,
      makePrompt(false),
      [binding(hostLocator, 'smtp_password')],
    ).pipe(Effect.flip)

    expect(error).toBe(failure)
    expect(state.writes).toEqual([])
  }),
)

it.effect('propagates a secret parse error from the store', () =>
  Effect.gen(function* () {
    const failure = SecretParseError.make({
      location: HOST_FILE,
      reason: 'expected a flat JSON object with string values',
    })
    const state = makeStoreState({ [HOST_FILE]: {} }, { failRead: failure })

    const error = yield* readSecret(state, hostLocator).pipe(Effect.flip)

    expect(error).toBe(failure)
  }),
)

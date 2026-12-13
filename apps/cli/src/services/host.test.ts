import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'

import { Host } from '#/models/host.ts'
import { User } from '#/models/user.ts'
import { HostService } from '#/services/host.ts'
import type { HostError, HostNotFoundError } from '#/services/host.ts'
import { ManifestInvalid, ManifestService } from '#/services/manifest.ts'
import type { ManifestApi } from '#/services/manifest.ts'
import { makeHostLayer, makeManifest, validManifest } from '#/test-support.ts'

const resolveHost = (name: string, manifest: ManifestApi = makeManifest()) =>
  Effect.gen(function* () {
    const hostService = yield* HostService
    return yield* hostService.resolve(name)
  }).pipe(
    // This test layer has no scoped resources, so building it per invocation is safe.
    // oxlint-disable-next-line effecttsgo/strict-effect-provide
    Effect.provide(makeHostLayer(manifest)),
  )

const expectHostNotFound = (error: HostError): HostNotFoundError => {
  if (error._tag !== 'HostNotFoundError') {
    throw new Error(`expected HostNotFoundError, got ${error._tag}`)
  }

  return error
}

it.effect('resolves a known host to a complete Host', () =>
  Effect.gen(function* () {
    const host = yield* resolveHost('intel-nixos')

    expect(host).toBeInstanceOf(Host)
    expect(host.name).toBe('intel-nixos')
    expect(host.accountName).toBe('alice')
    expect(host.user).toBeInstanceOf(User)
    expect(host.user.name).toBe('alice')
  }),
)

it.effect('reports an unknown host with the known host names', () =>
  Effect.gen(function* () {
    const failure = yield* resolveHost('sneaky').pipe(Effect.flip)
    const error = expectHostNotFound(failure)

    expect(error.hostName).toBe('sneaky')
    expect(error.knownHosts).toEqual(['intel-nixos', 'm1-mac'])
    expect(error.message).toBe("Host 'sneaky' is not registered. Known hosts: intel-nixos, m1-mac.")
  }),
)

it.effect('wraps a manifest failure with the host name and cause', () => {
  const failure = ManifestInvalid.make({ path: '/repo/config/manifest.json', reason: 'invalid' })
  const manifest = ManifestService.of({ resolveManifest: Effect.fail(failure) })

  return Effect.gen(function* () {
    const error = yield* resolveHost('intel-nixos', manifest).pipe(Effect.flip)

    expect(error._tag).toBe('HostResolutionError')
    if (error._tag !== 'HostResolutionError') return
    expect(error.hostName).toBe('intel-nixos')
    expect(error.cause).toBe(failure)
    expect(error.message).toContain("Failed to resolve host 'intel-nixos'")
    expect(error.message).toContain(failure.message)
  })
})

it.effect('renders an empty known-host list', () =>
  Effect.gen(function* () {
    const manifest = makeManifest({ ...validManifest, hosts: {} })
    const failure = yield* resolveHost('sneaky', manifest).pipe(Effect.flip)
    const error = expectHostNotFound(failure)

    expect(error.knownHosts).toEqual([])
    expect(error.message).toBe("Host 'sneaky' is not registered. Known hosts: (none).")
  }),
)

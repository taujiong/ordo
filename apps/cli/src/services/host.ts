import * as Array from 'effect/Array'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Schema from 'effect/Schema'

import type { Host } from '#/models/host.ts'
import { ManifestService } from '#/services/manifest.ts'

/** A host name that is not registered, with the names that are. */
export class HostNotFoundError extends Schema.TaggedError<HostNotFoundError, {}>()(
  'HostNotFoundError',
  {
    hostName: Schema.String,
    knownHosts: Schema.Array(Schema.String),
  },
) {
  override get message() {
    const knownHosts = this.knownHosts.length === 0 ? '(none)' : Array.join(this.knownHosts, ', ')
    return `Host '${this.hostName}' is not registered. Known hosts: ${knownHosts}.`
  }
}

/** The manifest could not be resolved for this host; `cause` carries the dependency failure. */
export class HostResolutionError extends Schema.TaggedError<HostResolutionError, {}>()(
  'HostResolutionError',
  {
    hostName: Schema.String,
    cause: Schema.ErrorInstance(),
  },
) {
  override get message() {
    return `Failed to resolve host '${this.hostName}':\n  ${this.cause.message}`
  }
}

export type HostError = HostNotFoundError | HostResolutionError

export interface HostApi {
  readonly resolve: (hostName: string) => Effect.Effect<Host, HostError>
}

export class HostService extends Context.Service<HostService, HostApi>()(
  '@ordo/cli/services/host/HostService',
) {}

export const HostLive = Layer.effect(
  HostService,
  Effect.gen(function* () {
    const manifestService = yield* ManifestService

    const resolve = (hostName: string): Effect.Effect<Host, HostError> =>
      Effect.gen(function* () {
        const manifest = yield* manifestService.resolveManifest

        return yield* Effect.fromOption(manifest.resolveHost(hostName), () =>
          HostNotFoundError.make({ hostName, knownHosts: manifest.hostNames }),
        )
      }).pipe(
        Effect.mapError((cause) =>
          Schema.is(HostNotFoundError)(cause)
            ? cause
            : HostResolutionError.make({ hostName, cause }),
        ),
      )

    return HostService.of({ resolve })
  }),
)

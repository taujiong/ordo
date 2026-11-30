import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import * as Array from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as Record_ from 'effect/Record'
import * as Schema from 'effect/Schema'

import { Manifest } from '#/models/manifest.ts'
import type { NixTypeSignature } from '#/models/nix.ts'
import { DarwinSchema, HomeManagerSchema, NixOSSchema } from '#/models/nix.ts'
import { CommandRunner, CommandRunnerLive } from '#/services/command-runner.ts'

const TestLayer = Layer.provideMerge(CommandRunnerLive, NodeServices.layer)

interface NixOption {
  readonly type: string
  readonly typeDescription: string
  readonly elementType: string | null
}

interface NixResult {
  readonly options: {
    readonly nixos: Record<string, NixOption>
    readonly darwin: Record<string, NixOption>
    readonly home: Record<string, NixOption>
  }
  readonly config: {
    readonly nixos: unknown
    readonly darwin: unknown
    readonly home: unknown
  }
}

interface SchemaNode {
  readonly ast?: {
    readonly annotations?: Record<string, unknown>
  }
  readonly fields?: Record<string, unknown>
}

/** Collapse a Nix option into the signature the schema annotations declare. */
const nixSignature = (option: NixOption): string => {
  if (option.type === 'bool') return 'bool'
  if (option.type === 'listOf' && option.elementType === 'str') return 'listOf<str>'
  if (option.type === 'either' && option.typeDescription === 'TOML value') return 'toml'

  return `${option.type}:${option.elementType ?? ''}`
}

const nixSignatures = (options: Record<string, NixOption>): Record<string, string> =>
  Record_.map(options, nixSignature)

const schemaSignatures = (schema: unknown, prefix = ''): Record<string, NixTypeSignature> => {
  const node = schema as SchemaNode
  const annotation = node.ast?.annotations?.['nixType']
  if (typeof annotation === 'string') {
    return { [prefix]: annotation as NixTypeSignature }
  }

  if (node.fields === undefined) {
    throw new Error(`schema leaf at '${prefix}' has no nixType annotation`)
  }

  return Record_.fromEntries(
    Array.flatMap(Record_.toEntries(node.fields), ([name, field]) =>
      Record_.toEntries(schemaSignatures(field, prefix === '' ? name : `${prefix}.${name}`)),
    ),
  )
}

it.layer(TestLayer, { buildPerTest: true })('nix schema alignment', (it) => {
  it.effect(
    'keeps option keys, option types, and injected values aligned',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const runner = yield* CommandRunner

        const root = path.resolve(import.meta.dirname, '../../../..')
        const exampleRoot = path.join(root, 'config-example')
        const source = yield* fs
          .readFileString(path.join(import.meta.dirname, 'nix-schema.nix'))
          .pipe(Effect.orDie)
        // git+file:// keeps Nix on the working tree without copying config/ into the
        // store; --impure exposes getEnv.
        const result = yield* runner.run('nix', ['eval', '--impure', '--json', '--expr', source], {
          cwd: root,
          env: { NIX_PATH: '', ORDO_REPO_ROOT: root },
          extendEnv: true,
        })

        if (result.exitCode !== 0) {
          return yield* Effect.die(
            new Error(`nix eval failed with exit code ${result.exitCode}:\n${result.stderr}`),
          )
        }

        const evaluated = (yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(
          result.stdout,
        )) as NixResult
        const manifestText = yield* fs
          .readFileString(path.join(exampleRoot, 'manifest.json'))
          .pipe(Effect.orDie)
        const manifestData = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(
          manifestText,
        ).pipe(Effect.orDie)
        const manifest = yield* Manifest.fromUnknown(manifestData).pipe(Effect.orDie)
        const intel = manifest.hosts['intel-nixos']
        const mac = manifest.hosts['m1-mac']
        if (intel === undefined || mac === undefined) {
          throw new Error('the example manifest must define intel-nixos and m1-mac')
        }

        expect(nixSignatures(evaluated.options.nixos)).toEqual(schemaSignatures(NixOSSchema))
        expect(nixSignatures(evaluated.options.darwin)).toEqual(schemaSignatures(DarwinSchema))
        expect(nixSignatures(evaluated.options.home)).toEqual(schemaSignatures(HomeManagerSchema))

        expect(evaluated.config.nixos).toEqual(intel.nixSystemConfigurations)
        expect(evaluated.config.darwin).toEqual(mac.nixSystemConfigurations)
        expect(evaluated.config.home).toEqual(intel.user.nixHomeConfigurations)
      }),
    180_000,
  )
})

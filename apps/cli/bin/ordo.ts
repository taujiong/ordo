#!/usr/bin/env node
import * as NodeRuntime from '@effect/platform-node/NodeRuntime'
import * as NodeServices from '@effect/platform-node/NodeServices'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'

import { program } from '#/commands/index.ts'
import { CommandRunnerLive } from '#/services/command-runner.ts'
import { HostLive } from '#/services/host.ts'
import { ManifestLive } from '#/services/manifest.ts'
import { NixLive } from '#/services/nix.ts'
import { SecretLive } from '#/services/secret.ts'
import { TofuLive } from '#/services/tofu.ts'
import { WorkspaceLive } from '#/services/workspace.ts'

import pkg from '../package.json' with { type: 'json' }

const WorkspaceLayer = Layer.provideMerge(
  WorkspaceLive,
  Layer.provideMerge(CommandRunnerLive, NodeServices.layer),
)

const NixLayer = Layer.provideMerge(NixLive, WorkspaceLayer)

const CoreLayer = Layer.provideMerge(SecretLive, NixLayer)

const ManifestLayer = Layer.provideMerge(ManifestLive, Layer.provideMerge(TofuLive, CoreLayer))

const AppLayer = Layer.provideMerge(HostLive, ManifestLayer)

NodeRuntime.runMain(Command.run(program, { version: pkg.version }).pipe(Effect.provide(AppLayer)))

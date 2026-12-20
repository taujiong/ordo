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
import { PromptLive } from '#/services/prompt.ts'
import { SecretLive } from '#/services/secret.ts'
import { SecretStoreLive } from '#/services/secret-store.ts'
import { TofuLive } from '#/services/tofu.ts'
import { WorkspaceLive } from '#/services/workspace.ts'

import pkg from '../package.json' with { type: 'json' }

const BaseLayer = Layer.provideMerge(CommandRunnerLive, NodeServices.layer)
const WorkspaceLayer = Layer.provideMerge(WorkspaceLive, BaseLayer)
const ManifestLayer = Layer.provideMerge(ManifestLive, WorkspaceLayer)
const PromptLayer = Layer.provideMerge(PromptLive, BaseLayer)
const SecretStoreLayer = Layer.provideMerge(SecretStoreLive, ManifestLayer)
const SecretLayer = Layer.provideMerge(
  SecretLive,
  Layer.mergeAll(SecretStoreLayer, PromptLayer),
)

const NixLayer = Layer.provideMerge(NixLive, SecretLayer)

const TofuLayer = Layer.provideMerge(TofuLive, NixLayer)

const AppLayer = Layer.provideMerge(HostLive, TofuLayer)

NodeRuntime.runMain(Command.run(program, { version: pkg.version }).pipe(Effect.provide(AppLayer)))

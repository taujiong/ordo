# CLI

`ordo` is an Effect 4 program (`effect/cli`, `effect/process`). `bin/ordo.ts` runs the TypeScript entry directly; there is no build step.

## Commands

- Put each command under `src/commands/`, mirroring its path, and register a named `xxxCommand` in the nearest `index.ts`.
- Put required positional arguments before `Argument.variadic`; pass optional values as flags.
- Forward child-process flags after `--`; a variadic argument swallows everything after it.

## Services and errors

- Use Effect for all new Node.js code: services, `Schema` validation, typed errors, resource scopes, and concurrency. Callbacks and untyped promises bypass the typed error and resource model.
- Wire each new service into the layer graph in `bin/ordo.ts` as a consumer of the layers it requires.
- `Manifest` decodes `config/manifest.json` strictly and runs the relational checks in `src/utils/manifest.ts`.
- `Secret` resolves an id under `config/secrets/` (no absolute paths or traversal), decrypts with the fixed `config/.sops.yaml`, and requires a flat string map. Errors never include decrypted output or parser messages.
- `Tofu` injects `config/secrets/providers/opentofu.yaml` into each `ordo tofu` run, including `plan`; `workspace bootstrap guest` disables injection, and the role is not access control.
- Map every failure through `toCliError`; the CLI exits with code 1 for every user error, so inspect the message and verify on the target.

## Tests

- Tests are colocated `*.test.ts` files; `pnpm exec vitest run --coverage` runs them.
- Coverage is enforced at 90% for statements, functions, branches, and lines over `apps/cli/src`; `bin/**`, existing command barrels, and `src/test-support.ts` are excluded, so add a new barrel to the exclusions or cover it.
- oxlint is type-aware and type-checked; treefmt formats TypeScript with oxfmt.

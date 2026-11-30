# CLI

`ordo` is an Effect 4 program (`effect/cli`, `effect/process`). `bin/ordo.ts` runs the TypeScript entry directly; there is no build step.

## Commands

- Put each command under `src/commands/`, mirroring its path, and register a named `xxxCommand` in the nearest `index.ts`.
- **Operands are positionals; options are flags.** Positionals answer what the command acts on; flags answer how it acts. Put a required operand in a positional. Prefer a flag for a single optional value, mode, or toggle. A multi-select operand may be a variadic positional; when it receives no values, that state must have an explicit meaning, such as "all".
- **Order from required to open-ended.** Put required positionals first and at most one `Argument.variadic` last. A single optional positional is the exception: it must be last and its absence must be unambiguous.
- **Defaults and targets are explicit.** Make every default visible in `--help`; Effect CLI does not print flag defaults automatically. Derive defaults from stable inputs, and make the operand explicit unless the command is about the current context; if it is, name that context in the command.
- **Forwarding is a boundary.** Give child-process arguments the trailing variadic. The first `--` ends CLI parsing; everything after it is passed through unchanged. When the child uses `--` itself, that separator belongs to the child: preserve it and document what it separates.
- **Help and consistency are the contract.** Usage, descriptions, defaults, and examples must agree; examples must be runnable as written. Use the same name and value type for the same concept across commands, and use typed choices for finite sets. Examples use the canonical `config-example` names: `intel-nixos`, `m1-mac`, `alice`, and `bob`.
- `host validate [<hosts>...]` checks references across the whole manifest, then validates files for every host when no hosts are given, or only the listed hosts. It prints one pretty-printed JSON issue envelope on stdout when checks fail, prints nothing on success, and exits with code 1 through `CliError.UserError`. Manifest issues use `<manifest path>#<dotted path>`; file issues use absolute paths. `host deploy <host>` checks the manifest references and only its target host's files before invoking deploy-rs.

## Services and errors

- Use Effect for all new Node.js code: services, `Schema` validation, typed errors, resource scopes, and concurrency. Callbacks and untyped promises bypass the typed error and resource model.
- Wire each new service into the layer graph in `bin/ordo.ts` as a consumer of the layers it requires.
- `ManifestService` exposes two methods: `manifest` reads `config/manifest.json` through `Workspace.configRoot` and decodes `ManifestSchema` into one issue per invalid location; `validate` checks only manifest references and returns issues whose paths include the manifest path.
- `host validate` and `host deploy` orchestrate `ManifestService.validate` with `HostService.validate` for the selected or target hosts. `HostService.validate` checks the host `default.nix` and host secret, and delegates the home Nix and user-secret checks to `UserService.validate`; file resolvers are private helpers. `Host` and `User` are pure data aliases.
- Validation output uses one `ValidationIssue` type from `src/utils/validate.ts`; schema errors, missing files, unknown hosts, and read errors share that shape. Issue conversion helpers live there, not in commands.
- `src/models/nix.ts` defines `NixOSSchema`, `DarwinSchema`, and `HomeManagerSchema`; every option is required, the schema has no defaults, and `HostSchema` selects the platform schema from `system`. Leaves carry a `nixType` annotation that the alignment test compares with `nix eval`.
- Base schemas live in `src/utils/common-schemas.ts`: `EmailSchema`, `UserNameSchema`, `AccountNameSchema`, `HostNameSchema`, `SmtpUserSchema`, `DomainSchema`, `PortSchema`, `SshPublicKeySchema`, and `TimeZoneSchema`. `AccountNameSchema` validates the Linux login-account override and `SmtpUserSchema` validates the external SMTP user name. Composite schemas stay beside their models. Models depend only on schemas and other models; services may depend on `Workspace`, and commands assemble services.
- `Secret` resolves an id under `config/secrets/` (no absolute paths or traversal), decrypts with the fixed `config/.sops.yaml`, and requires a flat string map. Errors never include decrypted output or parser messages.
- `Tofu` injects `config/secrets/providers/opentofu.yaml` into each `ordo tofu` run, including `plan`; `workspace bootstrap --role guest` disables injection, and the role is not access control.
- Map every failure to a `CliError`; commands that emit machine-readable output may write their payload first and then fail with `CliError.UserError`. The CLI exits with code 1 for every user error, so inspect the message and verify on the target.

## Tests

- Tests are colocated `*.test.ts` files; `pnpm exec vitest run --coverage` runs them. `src/config-example.test.ts` validates the tracked example with the real services; keep it green when the config contract changes.
- `src/utils/nix-schema.test.ts` runs `nix eval` against the tracked example and asserts that the Nix `custom.*` option keys and types match the three schemas and that the manifest values reach `config.custom`. It reads `src/utils/nix-schema.nix`, requires `nix` (it fails instead of skipping), and uses `git+file://` with `--impure` so dirty tracked files are visible without copying `config/` into the store. The `test-nix-schema` pre-commit hook runs it when a Nix source changes.
- Coverage is enforced at 90% for statements, functions, branches, and lines over `apps/cli/src`; `bin/**`, existing command barrels, and `src/test-support.ts` are excluded, so add a new barrel to the exclusions or cover it.
- oxlint is type-aware and type-checked; treefmt formats TypeScript with oxfmt.

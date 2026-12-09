# CLI

`ordo` is an Effect 4 program (`effect/cli`, `effect/process`). `bin/ordo.ts` runs the TypeScript entry directly; there is no build step.

## Commands

- Put each command under `src/commands/`, mirroring its path, and register a named `xxxCommand` in the nearest `index.ts`.
- **Operands are positionals; options are flags.** Positionals answer what the command acts on; flags answer how it acts. Put a required operand in a positional. Prefer a flag for a single optional value, mode, or toggle. A multi-select operand may be a variadic positional; when it receives no values, that state must have an explicit meaning, such as "all".
- **Order from required to open-ended.** Put required positionals first and at most one `Argument.variadic` last. A single optional positional is the exception: it must be last and its absence must be unambiguous.
- **Defaults and targets are explicit.** Make every default visible in `--help`; Effect CLI does not print flag defaults automatically. Derive defaults from stable inputs, and make the operand explicit unless the command is about the current context; if it is, name that context in the command.
- **Forwarding is a boundary.** Give child-process arguments the trailing variadic. The first `--` ends CLI parsing; everything after it is passed through unchanged. When the child uses `--` itself, that separator belongs to the child: preserve it and document what it separates.
- **Help and consistency are the contract.** Usage, descriptions, defaults, and examples must agree; examples must be runnable as written. Use the same name and value type for the same concept across commands, and use typed choices for finite sets. Examples use the canonical `config-example` names: `intel-nixos`, `m1-mac`, `alice`, and `bob`.
- `host deploy <host> [<args>...]` checks that `<host>` is a key in `config/manifest.json`, resolves its manifest `Host` and `User`, ensures their sops secrets, then runs deploy-rs with a `configRoot` override. The secret check decrypts the host and user files locally, so the operator's sops identity must decrypt them. It does not validate manifest references or host files before deploying.
- `tofu <stage> [<args>...]` ensures and injects the stage credentials before any command that reads them. `validate`, `fmt`, `version`, `init -backend=false`, a leading flag, and an empty argument list read no credentials and handle no secrets; `workspace bootstrap --role guest` uses `init -backend=false` for that reason.

## Services and errors

- Use Effect for all new Node.js code: services, `Schema` validation, typed errors, resource scopes, and concurrency. Callbacks and untyped promises bypass the typed error and resource model.
- Wire each new service into the layer graph in `bin/ordo.ts` as a consumer of the layers it requires.
- `ManifestService` exposes only `resolveManifest`: it reads `config/manifest.json` once through `Workspace.configRoot`, decodes `ManifestSchema`, and returns the decoded `Manifest`. `Manifest` exposes `hostNames`, `resolveHost(name)`, and `resolveUser(name)`; `Host` exposes `name`, `isDarwin`, `nixSystemConfigurationAttr`, `accountName` (the explicit login override or the person), and `user`. Add getters only when a consumer needs more.
- `src/models/nix.ts` defines `NixOSSchema`, `DarwinSchema`, and `HomeManagerSchema`; every option is required, and `HostSchema` selects the platform schema from `system`. No test compares these schemas with `nix eval`, so update them by hand when a `custom.*` option changes.
- Base schemas live in `src/utils/common-schemas.ts`: `EmailSchema`, `UserNameSchema`, `AccountNameSchema`, `HostNameSchema`, `SmtpUserSchema`, `DomainSchema`, `PortSchema`, `SshPublicKeySchema`, and `TimeZoneSchema`. `AccountNameSchema` validates the Linux login-account override and `SmtpUserSchema` validates the external SMTP user name. Composite schemas stay beside their models. Models depend only on schemas and other models; services may depend on `Workspace`, and commands assemble services.
- `Secret` resolves an id under `config/secrets/` (no absolute paths or traversal), decrypts with the fixed `config/.sops.yaml`, and requires a flat string map. `Secret.set` upserts a record of values for one file atomically (a new file in one `sops encrypt`, an existing file through a same-directory temporary copy). Values travel on stdin, never in argv. Do not manage creation rules: let sops report them. Errors never include decrypted or generated output.
- `src/utils/nix-sops-secret.ts` discovers the sops keys a host or its resolved home-manager user needs by evaluating `nix` attr paths with the `configRoot` override; it does not discover stage keys. `src/utils/shell.ts` exposes `isInteractiveShell` from `Stdio`.
- `src/utils/secret-ensure.ts` is the shared ensure algorithm: detect missing or empty values, require a blueprint for every missing key, fail with `MissingSecretsError` when a key is unregistered, a value is still missing in a non-interactive session, or the post-write verification fails, generate all values before writing any file, then verify. `ensureHostSecrets` composes host and user discovery with it and is called directly by `host deploy`; `Tofu` composes stage entries from `tofuSecretKeys`.
- `src/blueprints/secret.ts` maps every supported sops key to a description and generator. A new sops key needs a definition there; a new tofu credential also needs an entry in `tofuSecretKeys`, which defines the stage contract. Keep blueprints generic: no real hosts, users, domains, or provider account values. `restic_password` and `vaultwarden_admin_token` prompt for a user-chosen password instead of generating a random one; `vaultwarden_admin_token` is hashed with the official Argon2id preset through `nix shell nixpkgs#libargon2 -c argon2`.
- `Tofu` ensures and injects `config/secrets/tofu/<stage>.yaml` into the matching credential-reading invocation, including `plan` and `workspace bootstrap --role author`; `init -backend=false` reads no credentials, so `workspace bootstrap --role guest` skips both, and the role is not access control.
- Map every failure to a `CliError`; commands that emit machine-readable output may write their payload first and then fail with `CliError.UserError`. The CLI exits with code 1 for every user error, so inspect the message and verify on the target.

## Tests

- Tests are colocated `*.test.ts` files; `pnpm exec vitest run --coverage` runs them.
- Coverage is enforced at 90% for statements, functions, branches, and lines over `apps/cli/src`; `bin/**`, existing command barrels, and `src/test-support.ts` are excluded, so add a new barrel to the exclusions or cover it.
- oxlint is type-aware and type-checked; treefmt formats TypeScript with oxfmt.

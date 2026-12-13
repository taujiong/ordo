# CLI

`ordo` is an Effect 4 program (`effect/cli`, `effect/process`). `bin/ordo.ts` runs the TypeScript entry directly; there is no build step.

## Commands

- Put each command under `src/commands/`, mirroring its path, and register a named `xxxCommand` in the nearest `index.ts`.
- **Operands are positionals; options are flags.** Positionals answer what the command acts on; flags answer how it acts. Put a required operand in a positional. Prefer a flag for a single optional value, mode, or toggle. A multi-select operand may be a variadic positional; when it receives no values, that state must have an explicit meaning, such as "all".
- **Order from required to open-ended.** Put required positionals first and at most one `Argument.variadic` last. A single optional positional is the exception: it must be last and its absence must be unambiguous.
- **Defaults and targets are explicit.** Make every default visible in `--help`; Effect CLI does not print flag defaults automatically. Derive defaults from stable inputs, and make the operand explicit unless the command is about the current context; if it is, name that context in the command.
- **Forwarding is a boundary.** Give child-process arguments the trailing variadic. The first `--` ends CLI parsing; everything after it is passed through unchanged. When the child uses `--` itself, that separator belongs to the child: preserve it and document what it separates.
- **Help and consistency are the contract.** Usage, descriptions, defaults, and examples must agree; examples must be runnable as written. Use the same name and value type for the same concept across commands, and use typed choices for finite sets. Examples use the canonical `config-example` names: `intel-nixos`, `m1-mac`, `alice`, and `bob`.
- `host deploy <host> [<args>...]` resolves `<host>` through `HostService`, asks `NixService`
  for the host and user sops keys with one `nix eval`, ensures those secrets, then prepares a
  temporary flake tree (deployment flake plus `config/`) and runs deploy-rs there with no
  `--override-input`. The secret check decrypts the host and user files locally, so the
  operator's sops identity must decrypt them. Manifest-internal references are validated when
  the manifest is decoded; host files are still not validated before deploying.
- `tofu <stage> [<args>...]` ensures and injects the stage credentials before any command that reads them. `validate`, `fmt`, `version`, `init -backend=false`, a leading flag, and an empty argument list read no credentials and handle no secrets; `workspace bootstrap --role guest` uses `init -backend=false` for that reason.

## Services and errors

- Use Effect for all new Node.js code: services, `Schema` validation, typed errors, resource scopes, and concurrency. Callbacks and untyped promises bypass the typed error and resource model.
- A service exposes only its own domain errors. Wrap expected dependency failures at the
  service boundary as a service-owned `Schema.TaggedError` with `cause: Schema.ErrorInstance()`
  and a message that prefixes the cause message. Keep invariant violations as defects. Only
  foundational services (`CommandRunner`, `WorkspaceService`) expose their errors directly.
- Inline single-use constants and helpers at their call site; extract them only when at least two call sites need them.
- Wire each new service into the layer graph in `bin/ordo.ts` as a consumer of the layers it requires.
- `ManifestService` exposes only `resolveManifest`: it reads `config/manifest.json` once
  through `WorkspaceService.configRoot`, decodes and validates it through
  `Manifest.fromUnknown`, and returns the decoded `Manifest`. A workspace failure becomes
  `ManifestNotFound`; reading and decoding fail with `ManifestUnreadable` and
  `ManifestInvalid`. The public `ManifestError` union names only those service-owned errors.
  `Manifest` exposes `hostNames`, `resolveHost(name)`, and `resolveUser(name)`; `Host` exposes
  `name`, `isDarwin`, `nixSystemConfigurationAttr`, `accountName` (the explicit login override
  or the person), and `user` (the resolved `User`). Model lookups return `Option` and are
  confined to services and tests. Add getters only when a consumer needs more.
- `HostService` exposes only `resolve(hostName)`: it returns a complete `Host`, or fails with
  `HostNotFoundError` (carrying `hostName` and `knownHosts`) for an unknown host, or with
  `HostResolutionError` (carrying `hostName` and the manifest failure as `cause`). The public
  `HostError` union names no dependency error. Commands resolve hosts through it instead of
  inspecting manifest `Option` values.
- `src/models/nix.ts` defines `NixOSSchema`, `DarwinSchema`, and `HomeManagerSchema`; every option is required, and `HostSchema` selects the platform schema from `system`. No test compares these schemas with `nix eval`, so update them by hand when a `custom.*` option changes.
- Base schemas live in `src/utils/common-schemas.ts`: `EmailSchema`, `UserNameSchema`, `HostNameSchema`, `DomainSchema`, `PortSchema`, `Ed25519SshPublicKeySchema`, and `TimeZoneSchema`. `UserNameSchema` validates the manifest user identifiers, the Linux login-account override, and the SMTP user name. Composite schemas stay beside their models. Models depend only on schemas and other models; services may depend on other services, and commands assemble services.
- `SecretService` resolves a `SecretLocator` (defined in `src/blueprints/secret.ts`: a host name,
  user name, or `TofuStage`) to exactly one file under `config/secrets`: `hosts/<name>.yaml`,
  `users/<name>.yaml`, or `tofu/<stage>.yaml`. The service owns that mapping; the blueprint
  stays storage-agnostic. `decrypt` takes a locator; `ensure` takes locator-and-key
  requirements. It decrypts with the fixed `config/.sops.yaml`, requires a flat string map,
  and runs sops with `throwOnExitNonZero`. Writes decrypt an existing file once, merge the new
  values, and write one `sops encrypt` atomically through a same-directory temporary file.
  Values travel on stdin, never in argv. Do not manage creation rules: let sops report them.
  Error messages never include decrypted or generated output. Dependency failures become
  `SecretAccessError`, which carries the secret file and the failure as `cause`; the public
  `SecretError` union is `SecretParseError | MissingSecretsError | SecretAccessError`.
- `NixService` prepares a temporary deployment tree and discovers sops keys. `prepare` copies
  the contents of `nix/` into a scoped temp directory, flattening them into a flake root, and
  copies the fixed workspace `config/` to `./config`; it fails with `NixPrepareError`.
  `getSopsSecrets` runs one `nix eval` against `path:<root>/nix` with the `configRoot`
  override and returns sorted, deduplicated host and user `SecretRequirement` lists; it wraps
  workspace and command failures as `SopsDiscoveryError`, while malformed output or a path
  outside `secrets/hosts|users` is a defect. `src/utils/shell.ts` exposes `isInteractiveShell`
  from `Stdio`.
- `SecretService.ensure` detects missing or empty values, requires a `SecretDefinition` for every missing key, fails with `MissingSecretsError` only when a value is missing in a non-interactive session, treats an unregistered key or a failed post-write verification as a defect, generates all values before writing any file, then verifies only the files it wrote. `host deploy` passes host and user discoveries to it; `TofuService` maps each stage's `requiredSecrets` to locator-and-key requirements.
- `src/blueprints/secret.ts` maps every supported secret key to a description, a `redact` flag, and an optional generator; a definition without one uses the default prompt. Keep blueprints storage-agnostic: they must not know about sops paths or files. A new key needs a definition there; a new tofu credential also needs an entry in `tofuStageDefinitions` in `src/blueprints/tofu.ts`, which defines the stage contract. Keep blueprints generic: no real hosts, users, domains, or provider account values. `restic_password` and `vaultwarden_admin_token` prompt for a user-chosen password instead of generating a random one; `vaultwarden_admin_token` requires at least 8 characters and is hashed with the official Argon2id preset through `nix shell nixpkgs#libargon2 -c argon2`.
- `TofuService` ensures and injects `config/secrets/tofu/<stage>.yaml` into the matching
  credential-reading invocation, including `plan` and `workspace bootstrap --role author`;
  `init -backend=false` reads no credentials, so `workspace bootstrap --role guest` skips
  both, and the role is not access control. Dependency failures become `TofuInvocationError`,
  which carries the stage and the failure as `cause`; the public `TofuError` union names no
  dependency error.
- Map every expected failure to a `CliError`; reserve defects for internal inconsistencies, such as an unregistered sops key definition or a failed post-write secret verification. Commands that emit machine-readable output may write their payload first and then fail with `CliError.UserError`. The CLI exits with code 1 for every user error, so inspect the message and verify on the target.

## Tests

- Tests are colocated `*.test.ts` files; `pnpm exec vitest run --coverage` runs them.
- Coverage is enforced at 90% for statements, functions, branches, and lines over `apps/cli/src`; `bin/**`, existing command barrels, and `src/test-support.ts` are excluded, so add a new barrel to the exclusions or cover it.
- oxlint is type-aware and type-checked; treefmt formats TypeScript with oxfmt.

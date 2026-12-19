# CLI

`ordo` is an Effect 4 program (`effect/cli`, `effect/process`). `bin/ordo.ts` runs the TypeScript entry directly; there is no build step.

## Commands

- Put each command under `src/commands/`, mirroring its path, and register a named `xxxCommand` in the nearest `index.ts`.
- **Operands are positionals; options are flags.** Positionals answer what the command acts on; flags answer how it acts. Put a required operand in a positional. Prefer a flag for a single optional value, mode, or toggle. A multi-select operand may be a variadic positional; when it receives no values, that state must have an explicit meaning, such as "all".
- **Order from required to open-ended.** Put required positionals first and at most one `Argument.variadic` last. A single optional positional is the exception: it must be last and its absence must be unambiguous.
- **Defaults and targets are explicit.** Make every default visible in `--help`; Effect CLI does not print flag defaults automatically. Derive defaults from stable inputs, and make the operand explicit unless the command is about the current context; if it is, name that context in the command.
- **Forwarding is a boundary.** Give child-process arguments the trailing variadic. The first `--` ends CLI parsing; everything after it is passed through unchanged. When the child uses `--` itself, that separator belongs to the child: preserve it and document what it separates.
- **Help and consistency are the contract.** Usage, descriptions, defaults, and examples must agree; examples must be runnable as written. Use the same name and value type for the same concept across commands, and use typed choices for finite sets. Examples use neutral placeholder names such as `example-host`; they are illustrative until a workspace registers that host.
- `host deploy <host> [<args>...]` resolves `<host>` through `HostService`, generates
  `config/nix.json`, `config/hosts/<host>/host.json`, `config/homes/<person>@<host>.json`,
  and `config/.sops.yaml` from `config/manifest.yaml`, asks `NixService` for the host and user
  sops keys with one `nix eval`, ensures those secrets, then prepares a temporary flake tree
  (deployment flake plus `config/`) and runs deploy-rs there with no `--override-input`.
  Generation happens before discovery so the flake reads the current manifest and sops reads
  the current creation rules. The secret check decrypts the host and user files locally, so
  the operator's sops identity must decrypt them. Manifest-internal references are validated
  when the manifest is decoded; host files are still not validated before deploying.
- `tofu <stage> [<args>...]` generates `config/tofu.json` and then `config/.sops.yaml` before
  commands that read the configuration, then ensures and injects the stage credentials for
  commands that read them. `fmt`, `version`, a leading flag, and an empty argument list skip
  generation. Other config-reading commands generate both from `config/manifest.yaml`; without
  that file they fail with `TofuManifestError`, except `init -backend=false`, which skips
  generation so a guest `workspace bootstrap` works without a private config. `validate`, `fmt`,
  `version`, `init -backend=false`, a leading flag, and an empty argument list read no
  credentials and encrypt or decrypt no secret values; `validate` still regenerates both inputs
  when the manifest exists, and `workspace bootstrap --role guest` uses `init -backend=false`
  for that reason.

## Services and errors

- Use Effect for all new Node.js code: services, `Schema` validation, typed errors, resource scopes, and concurrency. Callbacks and untyped promises bypass the typed error and resource model.
- A service exposes only its own domain errors. Wrap expected dependency failures at the
  service boundary as a service-owned `Schema.TaggedError` with `cause: Schema.ErrorInstance()`
  and a message that prefixes the cause message. Keep invariant violations as defects. Only
  foundational services (`CommandRunner`, `WorkspaceService`) expose their errors directly.
- Inline single-use constants and helpers at their call site; extract them only when at least two call sites need them.
- Wire each new service into the layer graph in `bin/ordo.ts` as a consumer of the layers it requires.
- `ManifestService` exposes only `resolveManifest`: it reads `config/manifest.yaml` once
  through `WorkspaceService.configRoot`, parses it with the YAML 1.2 `yaml` package, decodes
  and validates it through `Manifest.fromUnknown`, and returns the decoded `Manifest`. A
  workspace failure becomes `ManifestNotFound`; reading, parsing, and decoding fail with
  `ManifestUnreadable` and `ManifestInvalid`. The public `ManifestError` union names only those
  service-owned errors. `ManifestSchema` models the source YAML, not the generated JSON.
  The `Manifest` constructor builds complete `User` and `Host` models through
  `User.fromManifest` and `Host.fromManifest`, resolving each host's user spec
  (`person`, optional `name`/`email` overrides) against the `users` registry.
  `Manifest` exposes `source` (for the renderers), `hostNames`,
  `resolveHost(name)`, and `resolveUser(name)`. User records require an `ageRecipient`, and
  `home.admins` is a non-empty list of existing users; reference validation also rejects
  unknown `home.admins` entries. `Host` exposes `name`, `system`, `user`, a complete resolved
  `User` (`person`, `name`, `email`, `sshPublicKey`, and deduplicated `authorizedSshKeys`),
  `nixHostConfigurations`, and `nixHomeConfigurations`. Model lookups return `Option` and are
  confined to services and tests. Add getters only when a consumer needs more.
- `HostService` exposes only `resolve(hostName)`: it returns a complete `Host`, or fails with
  `HostNotFoundError` (carrying `hostName` and `knownHosts`) for an unknown host, or with
  `HostResolutionError` (carrying `hostName` and the manifest failure as `cause`). The public
  `HostError` union names no dependency error. Commands resolve hosts through it instead of
  inspecting manifest `Option` values.
- `src/blueprints/nix.ts` defines the system contract and the Nix schemas.
  `NIX_DARWIN_SYSTEMS` and `NIXOS_SYSTEMS` list the supported systems, and
  `resolveNixSystemConfigurationAttr(system)` returns an Effect yielding
  `darwinConfigurations` or `nixosConfigurations`, failing with
  `UnsupportedNixSystemError`, whose message lists the supported systems.
  `NixOSConfigurationSchema`, `NixDarwinConfigurationSchema`, and
  `HomeManagerConfigurationSchema` are the three option schemas, covering NixOS,
  nix-darwin, and home-manager respectively, with defaults integrated at their definitions.
  Each mirrors the Nix option tree under `custom`, plus top-level `services` on host
  schemas, and keeps a decoding default at every level. Defaults: NixOS enables `openssh`,
  `msmtp`, and `smartd`; `postgresql`, `restic`, `vaultwarden`, `tailscale`, and `traefik` default off;
  Darwin enables `openssh` and defaults the rest off; home defaults `nix.injectAccessTokens`
  to true. In the manifest, host options live under `nixHostConfigurations.custom.*` and
  Traefik's native configuration under
  `nixHostConfigurations.services.traefik.dynamicConfigOptions` (validated by
  `TraefikDynamicConfigSchema`, with router `entrypoints` limited to `https` and defaulted);
  home options live under `user.nixHomeConfigurations.custom.*`. `custom.restic` exposes only `enable`, `repository`
  (default `null`; when set, non-empty), and `requiresMountsFor` (default `[]`); the restic
  module's `paths`, `exclude`, `prepareCommand`, and `units` remain Nix-only. The generated host module
  emits `{ custom }`, adding top-level `services` only when `custom.traefik.enable` is true.
  This blueprint is a leaf schema module: models and services may import it, but it must not
  import models or services. No test compares these schemas with `nix eval`, so update them
  by hand when an option changes.
- Base schemas live in `src/utils/common-schemas.ts`: `EmailSchema`, `UserNameSchema`, `HostNameSchema`, `DomainSchema`, `PortSchema`, `Ed25519SshPublicKeySchema`, `AgeRecipientSchema`, and `TimeZoneSchema`. `AgeRecipientSchema` validates a single age X25519 recipient: `age1` followed by 58 bech32 characters with a valid bech32 checksum. `UserNameSchema` validates the manifest user identifiers, the host login-account override, and the SMTP user name. Composite schemas stay beside their models. Models may import the leaf blueprint schemas; services may depend on other services, and commands assemble services.
- `SecretService` resolves a `SecretLocator` (defined in `src/blueprints/secret.ts`: a host name,
  user name, or `TofuStage`) to exactly one file under `config/secrets`: `hosts/<name>.yaml`,
  `users/<name>.yaml`, or `tofu/<stage>.yaml`. The service owns that mapping; the blueprint
  stays storage-agnostic. `decrypt` takes a locator; `ensure` takes locator-and-key
  requirements; `generateConfig` writes `config/.sops.yaml` and returns its path. It decrypts
  with the fixed `config/.sops.yaml`, requires a flat string map, and runs sops with
  `throwOnExitNonZero`. Writes decrypt an existing file once, merge the new values, and write
  one `sops encrypt` atomically through a same-directory temporary file. Values travel on
  stdin, never in argv. `generateConfig` resolves the manifest through `ManifestService` and
  renders `config/.sops.yaml` from `Manifest.source` with a private pure renderer: age anchors
  for all users sorted by name, then creation rules for hosts sorted by name (using
  `hosts.<host>.user.person`), one wildcard tofu rule over the deduplicated, sorted
  `home.admins`, and every user sorted by name, using YAML anchors and aliases. It writes with
  normal permissions; `decrypt` and `ensure` never generate the configuration implicitly.
  Generation writes only `.sops.yaml` and does not re-encrypt existing secret files; apply
  changed recipients to those files with `sops --config config/.sops.yaml updatekeys <file>`.
  Error messages never include
  decrypted or generated output. Dependency failures become `SecretAccessError`, which carries
  the secret file and the failure as `cause`, or `SecretConfigError`, which carries only the
  failure as `cause`; the public `SecretError` union is `SecretParseError | MissingSecretsError
  | SecretAccessError | SecretConfigError`.
- `NixService` generates the Nix inputs, prepares a temporary deployment tree, and discovers
  sops keys. `generateManifest` renders from the decoded `Manifest` and writes
  `config/nix.json`, `config/hosts/<host>/host.json`, and
  `config/homes/<person>@<host>.json` in place; the renderer stays private to this service,
  and the files carry deterministic insertion order. In `nix.json`, `home` projects only
  `home.timeZone` and each host `user` excludes `ageRecipient`; the file also carries `static`
  and per-host metadata. It fails with `NixManifestError`.
  `prepare` copies the contents of `nix/` into a scoped temp directory, flattening them into
  a flake root, and copies the fixed workspace `config/` to `./config`; it fails with
  `NixPrepareError`. `getSopsSecrets` runs one `nix eval` against
  `path:<root>/nix` with the `configRoot` override and returns sorted, deduplicated host and
  user `SecretRequirement` lists; it wraps workspace and command failures as
  `SopsDiscoveryError`, while malformed output or a path outside `secrets/hosts|users` is a
  defect. `src/utils/shell.ts` exposes `isInteractiveShell` from `Stdio`.
- `SecretService.ensure` detects missing or empty values, requires a `SecretDefinition` for every missing key, fails with `MissingSecretsError` only when a value is missing in a non-interactive session, treats an unregistered key or a failed post-write verification as a defect, generates all values before writing any file, then verifies only the files it wrote. `host deploy` passes host and user discoveries to it; `TofuService` maps each stage's `requiredSecrets` to locator-and-key requirements.
- `src/blueprints/secret.ts` maps every supported secret key to a description, a `redact` flag, and an optional generator; a definition without one uses the default prompt. Keep blueprints storage-agnostic: they must not know about sops paths or files. A new key needs a definition there; a new tofu credential also needs an entry in `tofuStageDefinitions` in `src/blueprints/tofu.ts`, which defines the stage contract. Keep blueprints generic: no real hosts, users, domains, or provider account values. `restic_password` and `vaultwarden_admin_token` prompt for a user-chosen password instead of generating a random one; `vaultwarden_admin_token` requires at least 8 characters and is hashed with the official Argon2id preset through `nix shell nixpkgs#libargon2 -c argon2`.
- `TofuService` generates `config/tofu.json` and ensures and injects
  `config/secrets/tofu/<stage>.yaml` into the matching credential-reading invocation,
  including `plan` and `workspace bootstrap --role author`. `generateManifest` renders the
  file from `Manifest.source` with a renderer private to the service and writes it in place;
  it fails with `TofuManifestError`. `invokeTofu` calls `SecretService.generateConfig`
  immediately after `generateManifest` in the same branch, so config-reading commands
  including `validate` write `config/tofu.json` and `config/.sops.yaml` before running; `fmt`,
  `version`, leading flags, empty arguments, and manifest-less guest `init -backend=false`
  skip both. When the manifest is absent, config-reading commands fail with
  `TofuManifestError`, except for `init -backend=false`, which is the guest-bootstrap path.
  `init -backend=false` reads no credentials, so `workspace bootstrap --role guest` skips
  secret handling, and the role is not access control. Dependency failures become
  `TofuInvocationError`, which carries the stage and the failure as `cause`; the public
  `TofuError` union names no dependency error.
- The renderers are pure; services serialize JSON outputs with `Formatter.formatJson` (the
  sops renderer emits YAML directly) and own file writes.
- Map every expected failure to a `CliError`; reserve defects for internal inconsistencies, such as an unregistered sops key definition or a failed post-write secret verification. Commands that emit machine-readable output may write their payload first and then fail with `CliError.UserError`. The CLI exits with code 1 for every user error, so inspect the message and verify on the target.

## Tests

- Tests are colocated `*.test.ts` files; `pnpm exec vitest run --coverage` runs them.
- Coverage is enforced at 90% for statements, functions, branches, and lines over `apps/cli/src`; `bin/**`, existing command barrels, and `src/test-support.ts` are excluded, so add a new barrel to the exclusions or cover it.
- oxlint is type-aware and type-checked; treefmt formats TypeScript with oxfmt.

# Nix

`nix/flake.nix` is the deployment flake; the root `flake.nix` only provides the dev shell. The
deployment flake defaults `configRoot` to the sibling `./config` and reads the generated
`config/nix.json`, `config/hosts/<host>/host.json`, and `config/homes/<person>@<host>.json`, so
`ordo host deploy` copies the deployment flake and the private config into one temporary flake
root and deploys there with no `--override-input`. To evaluate the flake from the repository,
generate those files first and pass `--override-input configRoot path:$PWD/config`; the default
`./config` resolves relative to the flake directory, and an explicit `path:` input copies the
working tree without Git filtering.

## Wiring

- Modules are collected recursively from `common/`, `nixos/`, `darwin/`, and `home/`; there is no registry. A helper `.nix` file inside those trees is evaluated as a module, so keep helpers outside them.
- Sort Nix module argument lists by word length ascending, then alphabetically ascending, with
  `...` last.
- `config/nix.json`, `config/hosts/<host>/host.json`, and
  `config/homes/<person>@<host>.json` are generated from `config/manifest.yaml` by
  `ordo host deploy`. They are written with normal permissions; do not edit them by hand;
  regenerate them through the CLI.
- System modules receive `lib`, `manifest` (the parsed `nix.json`), `configRoot`, and `host`;
  home modules receive `host`, `manifest`, and `configRoot` through
  `home-manager.extraSpecialArgs`, plus home-manager's own `lib`. `nix/lib.nix` is imported
  directly as `customLib` where needed (flakes and `nix/common/home-manager.nix`); do not merge
  it into `lib` with `lib.extend` or pass it through `specialArgs` unless a module needs it.
  `host` is the complete `manifest.hosts.<host>` entry, including `name`; `host.user` is the
  resolved user record carrying `person`, `name`, `email`, `sshPublicKey`, and
  `authorizedSshKeys`. A module that needs another host reads `manifest.hosts.<other>`;
  `nix/home/ssh.nix` is the current example.
- The flake filters `manifest.hosts` by `system` into `nixosConfigurations` and
  `darwinConfigurations`, then loads `${configRoot}/hosts/<host>`. Each host's
  `default.nix` takes `{ lib, ... }:` and imports the generated host module with
  `(lib.modules.importJSON ./host.json)` relative to itself as the last entry in `imports`, so
  native settings keep working and generated settings are merged by the module system.
  `nix/common/home-manager.nix` imports `config/homes/<person>@<host>.nix` and the
  generated `config/homes/<person>@<host>.json`; the home file owns native settings such as
  `home.stateVersion`, and the generated module owns the `custom.*` surface.
- `x86_64-darwin` hosts evaluate with the 26.05 input set (`nixpkgs-2605`, `home-manager-2605`,
  `nix-darwin-2605`); other systems use the unstable inputs.
  `customLib.system.usesRelease2605` selects the input set in both flakes, `deploy.nodes`, and
  `packages`. Modules must evaluate under both home-manager releases; gate option-shape
  differences on `config.home.version.release` with a comment explaining the versions.
- Modules under `nix/` read `config/` through `configRoot`, never a relative path; inside `config/hosts/<host>/`, relative imports such as `./hardware.nix` and the generated `./host.json` are normal.
- Never change `system.stateVersion` or `home.stateVersion` on an existing host; copy the value from a host on the same system. `x86_64-darwin` hosts use `home.stateVersion = "26.05"` for the 26.05 home-manager inputs; hosts on the unstable inputs use `"26.11"`.

## Custom options

`config/manifest.yaml` is the source. Each host's `nixHostConfigurations` entries and its
`user.nixHomeConfigurations` entries are sparse; host non-service options live under
`nixHostConfigurations.custom.*`, host services under `nixHostConfigurations.services.*`, and
home options under `hosts.<host>.user.nixHomeConfigurations.custom.*`.
`apps/cli/src/blueprints/nix.ts` supplies the platform defaults
(`NixOSConfigurationSchema`, `NixDarwinConfigurationSchema`, and
`HomeManagerConfigurationSchema`) and `NixService` expands the full platform surface into
`config/hosts/<host>/host.json` and `config/homes/<person>@<host>.json`. The generated files
therefore remain explicit even though the source omits defaults. Keep the CLI schema in sync
with `nix/` by hand when an option changes. Each domain declares its own options: NixOS modules
in `nix/nixos/`, nix-darwin modules in `nix/darwin/`, and home-manager modules in
`nix/home/`. Do not share option declarations through `nix/common/`.

- Service switches use `lib.mkEnableOption`; the generated custom surface always sets them,
  so the configuration never relies on the implicit `false` default.
- Declare options under one `options.custom.<service>` attrset, even when the module has a single option.
- Boolean behavior flags such as `custom.tailscale.advertiseExitNode` and `custom.nix.injectAccessTokens` declare a required `bool` with `lib.mkOption` and no default; the schema supplies their values.
- Traefik is special: `custom.traefik` keeps only `enable`. The dynamic configuration is the
  native `services.traefik.dynamicConfigOptions`, written by the generated host module for
  enabled hosts. In the manifest these are `nixHostConfigurations.custom.traefik.enable` and
  `nixHostConfigurations.services.traefik.dynamicConfigOptions`. NixOS uses nixpkgs' option
  directly; the nix-darwin module declares the same option for its launchd daemon.
  `nix/nixos/traefik.nix` contributes the dashboard router, and
  `nix/nixos/vaultwarden.nix` contributes its own route. Do not use `lib.recursiveUpdate`
  here; the module system merges the generated and service-owned definitions.
- Native NixOS, nix-darwin, and home-manager settings belong in `config/hosts/<host>/default.nix`
  or `config/homes/<person>@<host>.nix`. The generated host module is a general Nix module, so
  future renderer changes can add native values without changing the flake; the source YAML
  does not expose arbitrary native config beyond the Traefik dynamic configuration.
- Modules under `nix/` may contribute native options directly; `custom.*` is the user-facing configuration surface, not the only module interface. `nix/nixos/vaultwarden.nix` writing `services.traefik.dynamicConfigOptions` is the current example.
- Install-time exceptions: `nix/nixos/raid.nix` follows `boot.swraid.enable` because disko or `hardware.nix` owns it; it has no `custom` switch. Always-on baseline modules (sops, users, nix gc, home programs) have no switch.

| Domain       | Options                                                                                                                         | Native gate                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| NixOS        | `custom.openssh.enable`                                                                                                         | `services.openssh`              |
| NixOS        | `custom.tailscale.enable`                                                                                                       | `services.tailscale`            |
| NixOS        | `custom.tailscale.advertiseExitNode` (required)                                                                                 | `services.tailscale`            |
| NixOS        | `custom.traefik.enable`; native `services.traefik.dynamicConfigOptions`                                                         | `services.traefik`              |
| NixOS        | `custom.postgresql.enable`                                                                                                      | `services.postgresql`           |
| NixOS        | `custom.restic.enable`, `repository`, `requiresMountsFor`; Nix-only `custom.restic.paths`, `exclude`, `prepareCommand`, `units` | `services.restic.backups.local` |
| NixOS        | `custom.vaultwarden.enable`                                                                                                     | `services.vaultwarden`          |
| NixOS        | `custom.smartd.enable`                                                                                                          | `services.smartd`               |
| NixOS        | `custom.msmtp.enable`                                                                                                           | `programs.msmtp`                |
| nix-darwin   | `custom.openssh.enable`                                                                                                         | `services.openssh`              |
| nix-darwin   | `custom.tailscale.enable`                                                                                                       | `services.tailscale`            |
| nix-darwin   | `custom.tailscale.advertiseExitNode` (required)                                                                                 | `services.tailscale`            |
| nix-darwin   | `custom.traefik.enable`; native `services.traefik.dynamicConfigOptions`                                                         | ordo-owned launchd daemon       |
| home-manager | `custom.nix.injectAccessTokens` (required)                                                                                      | sops access-token configuration |

## Where to edit

| Change                                                 | File                                                                              |
| ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Host options (`custom.*`, `services.*`)                | `config/manifest.yaml` (`hosts.<host>.nixHostConfigurations`)                     |
| Home ordo options                                      | `config/manifest.yaml` (`hosts.<host>.user.nixHomeConfigurations.custom.*`)       |
| Host expressions                                       | `config/hosts/<host>/default.nix`                                                 |
| Native home expressions                                | `config/homes/<person>@<host>.nix`                                                |
| Nix-only `custom.*` values (install-time)              | `config/hosts/<host>/default.nix`                                                 |
| Shared behavior                                        | `nix/common/<name>.nix`, `nix/nixos/<service>.nix`, or `nix/darwin/<service>.nix` |
| Shared home packages or settings                       | `nix/home/<name>.nix`                                                             |
| Install-time host files (do not change on a live host) | `config/hosts/<host>/disko.nix`, `hardware.nix`, or `facter.json`                 |
| Flake outputs                                          | `nix/flake.nix` (deployment; the root `flake.nix` is the dev shell)               |

## Deploy and verify

`ordo host deploy <host> [<args>...]` generates `config/nix.json`,
`config/hosts/<host>/host.json`, and `config/homes/<person>@<host>.json`, evaluates the sops
declarations through `nix/flake.nix` with a `configRoot` override, ensures the discovered host
and user secrets, then prepares a temporary flake tree with the private `config/` copied to
`./config` and runs deploy-rs there. Generation happens before discovery, so the flake always
reads the current manifest. The host must equal a key in `manifest.hosts`; a macOS hostname
such as `example-host.local` is not a key. deploy-rs connects as the resolved login account
(`hosts.<host>.user.name`), so preflight with `ssh <account>@<host> true`.

There is no standalone generation command. To evaluate the flake directly after editing
`manifest.yaml`, first run `ordo host deploy <host> -- --dry-activate` (or a real deploy) to
regenerate the inputs, then run the `nix eval`/`nix build` commands below. Generation runs
before sops discovery, so the files are refreshed even if the later secret check or deploy
fails. Direct `nix eval` does not check that the generated files are current.

For a host's first deploy, follow the stage order in `tofu/AGENTS.md`. SSH resolves non-local hosts to `hosts.<host>.fqdn` (the `<host>.host.<domain>` name consumed by `nix/home/ssh.nix` and published by `platform`); before that record exists, add a temporary `Host <host>` block with `HostName <address>` to `~/.ssh/config.local`, then remove it once `platform` creates the record. A non-NixOS target needs Nix installed because deploy-rs builds remotely.

1. Preview the activation: `ordo host deploy <host> -- --dry-activate`, or state the exact impact. On Darwin, `--dry-activate` only proves the build; state the activation impact explicitly. Get the user's approval before the real deploy.
2. Deploy: `ordo host deploy <host>`.
3. Verify on the host: check every service the change touches and `tailscale status`. On NixOS, check `systemctl --failed`; on Darwin, check the affected launchd service with `launchctl list | grep <label>` and the active generation with `nix-env -p /nix/var/nix/profiles/system --list-generations`. Report what you observed, not the exit code.

deploy-rs builds remotely and keeps `magicRollback` enabled; leave it that way.

## Validate

Run these from the repository root:

```bash
# Dev shell for every supported system
nix flake check --all-systems --no-build

# Regenerate the Nix inputs, then evaluate the deployment flake
ordo host deploy <host> -- --dry-activate
nix eval --raw \
  path:$PWD/nix#nixosConfigurations.<host>.config.system.build.toplevel.drvPath \
  --override-input configRoot path:$PWD/config
nix build --no-link \
  path:$PWD/nix#nixosConfigurations.<host>.config.system.build.toplevel \
  --override-input configRoot path:$PWD/config
```

For a Darwin host, substitute `darwinConfigurations.<host>` in the `eval` and `build`
commands. The `eval` checks evaluation without building; the build catches failures evaluation
misses and needs a builder for the host's system. The root dev shell and the deployment flake
share the supported-system list in `nix/lib.nix` (`aarch64-darwin`, `aarch64-linux`,
`x86_64-darwin`, `x86_64-linux`). `x86_64-darwin` uses the 26.05 inputs and emits Nixpkgs'
last-release warning; the remaining systems use the unstable inputs.

## Traps

- `nix/common/sops.nix` reads `config/secrets/hosts/<host>.yaml` and derives the age key from `~/.ssh/id_<host.user.name>`; `nix/home/sops.nix` reads `config/secrets/users/<person>.yaml` and derives its age key from `~/.ssh/id_<host.user.name>`. There is no generated `.sops.yaml`: `SecretStore` derives recipients from the manifest when writing (host: the resolved user's `ageRecipient`, `resolveHost(name).user.ageRecipient`, user: the user's `ageRecipient`, tofu: `home.admins` age recipients) and passes them with `--age`. Existing `config/.sops.yaml` files can be deleted manually; changed recipients apply on the next write, or re-encrypt an existing file with `sops decrypt` plus `sops encrypt --age`.
- On Darwin, sops activation restarts the agent asynchronously; a launchd service that reads a sops file must wait for it, as the 60-second loops in `nix/darwin/tailscale.nix` and `nix/darwin/traefik.nix` do.
- `config/nix.json`, `config/hosts/<host>/host.json`,
  `config/homes/<person>@<host>.json`, and `config/tofu.json` are generated inputs, not source.
  Do not edit them by hand; change `config/manifest.yaml` or the schemas and regenerate.
  Generation does not delete files for hosts or users removed from the manifest; they are never
  imported, but remove them manually when renaming for clarity.

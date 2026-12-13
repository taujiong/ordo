# Nix

`nix/flake.nix` is the deployment flake; the root `flake.nix` only provides the dev shell. The
deployment flake defaults `configRoot` to the sibling `./config`, so `ordo host deploy` copies
the deployment flake and the private config into one temporary flake root and deploys there
with no `--override-input`. To evaluate the flake from the repository, pass
`--override-input configRoot path:$PWD/config` or `path:$PWD/config-example`: the default
`./config` resolves relative to the flake directory, and an explicit `path:` input copies the
working tree without Git filtering.

## Wiring

- Modules are collected recursively from `common/`, `nixos/`, `darwin/`, and `home/`; there is no registry. A helper `.nix` file inside those trees is evaluated as a module, so keep helpers outside them.
- `config-example/` is the tracked, sanitized sample and a valid `configRoot` input; keep it
  evaluable. When a module starts requiring a new host, home, or secret file, add it to the
  example in the same change.
- System modules receive `lib` (with `lib.custom`), `manifest`, `configRoot`, `host`, and
  `user`; home modules receive `host`, `manifest`, `configRoot`, `user`, and home-manager's
  `lib`, which has no `lib.custom`. `nix/flake.nix` resolves `hosts.<host>.user` against
  `manifest.users` once; the current host's merged record is `user`, and `host` carries no
  user spec. A module that needs another host's login account reads the raw spec in
  `manifest.hosts.<host>.user` and applies the `name or person` fallback, as
  `nix/home/ssh.nix` does.
- Modules under `nix/` read `config/` through `configRoot`, never a relative path; inside `config/hosts/<host>/`, relative imports such as `./hardware.nix` are normal.
- `nix/flake.nix` injects `custom = host.nixSystemConfigurations` centrally and
  `nix/common/home-manager.nix` injects `custom = user.nixHomeConfigurations`, so a host's
  `default.nix` keeps native settings and never repeats the manifest data. A host may set
  `internal.*` from `default.nix` when the value depends on install-time state.
- Home-manager runs only for the resolved `user.name` (the login account) and imports `config/homes/<user.person>@<host>.nix`; that file carries native settings such as `home.stateVersion`, while home `custom.*` options come from the manifest. It is mandatory; a missing file fails evaluation.
- Never change `system.stateVersion` or `home.stateVersion` on an existing host; copy the value from a host on the same system.

## Custom options

`manifest.hosts.<host>.nixSystemConfigurations` and `manifest.hosts.<host>.user.nixHomeConfigurations` configure every `custom.*` option. The manifest schema (`apps/cli/src/models/nix.ts`) has no defaults, so a host lists the full surface its system supports; `system` selects the platform surface. Nix declarations may still default a switch to `false`, but the schema requires every value. Keep the CLI schema in sync with `nix/` by hand when an option changes. Each domain declares its own options: NixOS modules in `nix/nixos/`, nix-darwin modules in `nix/darwin/`, and home-manager modules in `nix/home/`. Do not share option declarations through `nix/common/`.

- Service switches use `lib.mkEnableOption`, which supplies the implicit `false` default, but the manifest schema requires every switch and every host sets it explicitly, so the configuration never relies on that default. The module gates on the switch and sets the native enable inside the gate; the manifest never sets the native enable.
- Declare options under one `options.custom.<service>` attrset, even when the module has a single option.
- Boolean behavior flags such as `custom.tailscale.advertiseExitNode` and `custom.nix.injectAccessTokens` declare a required `bool` with `lib.mkOption` and no default, so evaluation fails until every host or home sets them.
- Options without a natural switch keep their own names: `custom.traefik.dynamicConfigOptions` is data. The Nix module keeps its own default, but the manifest still requires a value.
- Native NixOS, nix-darwin, and home-manager settings belong in `config/hosts/<host>/default.nix` or `config/homes/<person>@<host>.nix`, never in JSON.
- Modules under `nix/` may contribute native options directly; `custom.*` is the user-facing configuration surface, not the only internal interface. `nix/nixos/vaultwarden.nix` writing `services.traefik.dynamicConfigOptions` is the current example.
- Keep install-time state out of the manifest: `internal.restic` is declared in `nix/nixos/restic.nix`, contributes from `postgresql.nix` and `vaultwarden.nix`, and a host's `default.nix` sets its repository. `internal.*` is not part of the manifest contract.
- Install-time exceptions: `nix/nixos/raid.nix` follows `boot.swraid.enable` because disko or `hardware.nix` owns it; it has no `custom` switch. Always-on baseline modules (sops, users, nix gc, home programs) have no switch.

| Domain       | Options                                                        | Native gate                     |
| ------------ | -------------------------------------------------------------- | ------------------------------- |
| NixOS        | `custom.openssh.enable`                                        | `services.openssh`              |
| NixOS        | `custom.tailscale.enable`                                      | `services.tailscale`            |
| NixOS        | `custom.tailscale.advertiseExitNode` (required)                | `services.tailscale`            |
| NixOS        | `custom.traefik.enable`, `custom.traefik.dynamicConfigOptions` | `services.traefik`              |
| NixOS        | `custom.postgresql.enable`                                     | `services.postgresql`           |
| NixOS        | `custom.vaultwarden.enable`                                    | `services.vaultwarden`          |
| NixOS        | `custom.smartd.enable`                                         | `services.smartd`               |
| NixOS        | `custom.msmtp.enable`                                          | `programs.msmtp`                |
| nix-darwin   | `custom.openssh.enable`                                        | `services.openssh`              |
| nix-darwin   | `custom.tailscale.enable`                                      | `services.tailscale`            |
| nix-darwin   | `custom.tailscale.advertiseExitNode` (required)                | `services.tailscale`            |
| nix-darwin   | `custom.traefik.enable`, `custom.traefik.dynamicConfigOptions` | ordo-owned launchd daemon       |
| home-manager | `custom.nix.injectAccessTokens` (required)                     | sops access-token configuration |

`internal.restic.*` stays NixOS-only and activates `services.restic.backups.local` when `repository` is set; it is configured from `default.nix` and the service modules, never from the manifest.

## Where to edit

| Change                                                 | File                                                                              |
| ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Host service options                                   | `config/manifest.json` (`hosts.<host>.nixSystemConfigurations`)                   |
| Host expressions                                       | `config/hosts/<host>/default.nix`                                                 |
| Home ordo options                                      | `config/manifest.json` (`hosts.<host>.user.nixHomeConfigurations`)                |
| Native home expressions                                | `config/homes/<person>@<host>.nix`                                                |
| Internal option values (install-time)                  | `config/hosts/<host>/default.nix`                                                 |
| Shared behavior                                        | `nix/common/<name>.nix`, `nix/nixos/<service>.nix`, or `nix/darwin/<service>.nix` |
| Shared home packages or settings                       | `nix/home/<name>.nix`                                                             |
| Install-time host files (do not change on a live host) | `config/hosts/<host>/disko.nix`, `hardware.nix`, or `facter.json`                 |
| Flake outputs                                          | `nix/flake.nix` (deployment; the root `flake.nix` is the dev shell)               |

## Deploy and verify

`ordo host deploy <host> [<args>...]` evaluates the sops declarations through `nix/flake.nix`
with a `configRoot` override, ensures the discovered host and user secrets, then prepares a
temporary flake tree with the private `config/` copied to `./config` and runs deploy-rs there.
The host must equal a key in `manifest.hosts`; a macOS hostname such as `m1-mac.local` is not
a key. deploy-rs connects as the resolved login account (`hosts.<host>.user.name`, defaulting
to `person`), so preflight with `ssh <account>@<host> true`.

For a host's first deploy, follow the stage order in `opentofu/AGENTS.md`. SSH resolves non-local hosts to `<host>.host.<domain>` through the config from `nix/home/ssh.nix`; before that record exists, add a temporary `Host <host>` block with `HostName <address>` to `~/.ssh/config.local`, then remove it once `platform` creates the record. A non-NixOS target needs Nix installed because deploy-rs builds remotely.

1. Preview the activation: `ordo host deploy <host> -- --dry-activate`, or state the exact impact. On Darwin, `--dry-activate` only proves the build; state the activation impact explicitly. Get the user's approval before the real deploy.
2. Deploy: `ordo host deploy <host>`.
3. Verify on the host: check every service the change touches and `tailscale status`. On NixOS, check `systemctl --failed`; on Darwin, check the affected launchd service with `launchctl list | grep <label>` and the active generation with `nix-env -p /nix/var/nix/profiles/system --list-generations`. Report what you observed, not the exit code.

deploy-rs builds remotely and keeps `magicRollback` enabled; leave it that way.

## Validate

Run these from the repository root:

```bash
# Dev shell for every supported system
nix flake check --all-systems --no-build

# Deployment flake: the removed checks output is replaced by host drvPath evaluation
nix eval --raw \
  path:$PWD/nix#nixosConfigurations.<host>.config.system.build.toplevel.drvPath \
  --override-input configRoot path:$PWD/config
nix build --no-link \
  path:$PWD/nix#nixosConfigurations.<host>.config.system.build.toplevel \
  --override-input configRoot path:$PWD/config
```

For a Darwin host, substitute `darwinConfigurations.<host>` in the `eval` and `build`
commands. The `eval` checks evaluation without building; the build catches failures evaluation
misses and needs a builder for the host's system. The example hosts are `intel-nixos` and
`m1-mac`; use `--override-input configRoot path:$PWD/config-example` for them. The root dev
shell and the deployment flake share the supported-system list in `nix/lib.nix`
(`aarch64-darwin`, `aarch64-linux`, `x86_64-linux`).

## Traps

- `nix/common/sops.nix` reads `config/secrets/hosts/<host>.yaml` and derives the age key from `~/.ssh/id_<user.name>`; `nix/home/sops.nix` reads `config/secrets/users/<person>.yaml` and derives its age key from `~/.ssh/id_<user.name>`. A new host or user secret file needs a `creation_rules` entry in `config/.sops.yaml`; `secrets/tofu/` files share one wildcard rule.
- On Darwin, sops activation restarts the agent asynchronously; a launchd service that reads a sops file must wait for it, as the 60-second loops in `nix/darwin/tailscale.nix` and `nix/darwin/traefik.nix` do.

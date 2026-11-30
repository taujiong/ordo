# Nix

`nix/` renders `config/` into NixOS, nix-darwin, and home-manager configurations. The flake defaults `configRoot` to the tracked `path:./config-example`; a private tree is injected with `--override-input configRoot path:$PWD/config`. Because a path input inside the Git repository is filtered through Git, the override is also what makes the ignored private tree visible.

## Wiring

- Modules are collected recursively from `common/`, `nixos/`, `darwin/`, and `home/`; there is no registry. A helper `.nix` file inside those trees is evaluated as a module, so keep helpers outside them.
- `config-example/` is the tracked, sanitized sample and the default `configRoot`; keep it evaluable. When a module starts requiring a new host, home, or secret file, add it to the example in the same change.
- System modules receive `lib` (with `lib.custom`), `manifest`, `configRoot`, `host`, and `user`; home modules receive `host`, `manifest`, `configRoot`, `user`, and home-manager's `lib`, which has no `lib.custom`. `flake.nix` resolves `hosts.<host>.user` against `manifest.users` once; the current host's merged record is `user`, and `host` carries no user spec. A module that needs another host's login account reads the raw spec in `manifest.hosts.<host>.user` and applies the `name or person` fallback, as `nix/home/ssh.nix` does.
- Modules under `nix/` read `config/` through `configRoot`, never a relative path; inside `config/hosts/<host>/`, relative imports such as `./host.json` are normal.
- `config/hosts/<host>/default.nix` imports `host.json` with `lib.modules.importJSON`; the JSON is plain data, so keep `imports`, `mkIf`, and `mkForce` in the Nix file.
- Home-manager runs only for the resolved `user.name` (the login account) and imports `config/homes/<user.person>@<host>.nix`; that file carries native settings such as `home.stateVersion` and the home `custom.*` options. It is mandatory; a missing file fails evaluation.
- Never change `system.stateVersion` or `home.stateVersion` on an existing host; copy the value from a host on the same system.

## Custom options

`config/hosts/<host>/host.json` configures only `custom.*`; a home sets its `custom.*` options in `config/homes/<person>@<host>.nix`. Each domain declares its own options: NixOS modules in `nix/nixos/`, nix-darwin modules in `nix/darwin/`, and home-manager modules in `nix/home/`. Do not share option declarations through `nix/common/`.

- Service switches use `lib.mkEnableOption`, which supplies the implicit `false` default. Every host still sets each switch explicitly in `host.json` (or the home file for home switches), so the configuration never relies on that default. The module gates on the switch and sets the native enable inside the gate; `host.json` never sets the native enable.
- Declare options under one `options.custom.<service>` attrset, even when the module has a single option.
- Boolean behavior flags such as `custom.tailscale.advertiseExitNode` and `custom.nix.injectAccessTokens` declare a required `bool` with `lib.mkOption` and no default, so evaluation fails until every host or home sets them.
- Options without a natural switch keep their own names and may have defaults: `custom.restic.repository` gates the backup job, and `custom.traefik.dynamicConfigOptions` and `custom.ecmascript.globalPackages` are data.
- Native NixOS, nix-darwin, and home-manager settings belong in `config/hosts/<host>/default.nix` or `config/homes/<person>@<host>.nix`, never in JSON.
- Modules under `nix/` may contribute native options directly; `custom.*` is the user-facing configuration surface, not the only internal interface. `nix/nixos/vaultwarden.nix` writing `services.traefik.dynamicConfigOptions` is the current example.
- A host may set `custom.*` from its `default.nix` when the value depends on install-time state; `custom.restic` in `config/hosts/vision/default.nix` is the current example.
- Install-time exceptions: `nix/nixos/raid.nix` follows `boot.swraid.enable` because disko or `hardware.nix` owns it; it has no `custom` switch. Always-on baseline modules (sops, users, nix gc, home programs) have no switch.

| Domain       | Options                                                        | Native gate                                              |
| ------------ | -------------------------------------------------------------- | -------------------------------------------------------- |
| NixOS        | `custom.openssh.enable`                                        | `services.openssh`                                       |
| NixOS        | `custom.tailscale.enable`                                      | `services.tailscale`                                     |
| NixOS        | `custom.tailscale.advertiseExitNode` (required)                | `services.tailscale`                                     |
| NixOS        | `custom.traefik.enable`, `custom.traefik.dynamicConfigOptions` | `services.traefik`                                       |
| NixOS        | `custom.postgresql.enable`                                     | `services.postgresql`                                    |
| NixOS        | `custom.vaultwarden.enable`                                    | `services.vaultwarden`                                   |
| NixOS        | `custom.smartd.enable`                                         | `services.smartd`                                        |
| NixOS        | `custom.msmtp.enable`                                          | `programs.msmtp`                                         |
| NixOS        | `custom.restic.*`                                              | `services.restic.backups.local` when `repository` is set |
| nix-darwin   | `custom.openssh.enable`                                        | `services.openssh`                                       |
| nix-darwin   | `custom.tailscale.enable`                                      | `services.tailscale`                                     |
| nix-darwin   | `custom.tailscale.advertiseExitNode` (required)                | `services.tailscale`                                     |
| nix-darwin   | `custom.traefik.enable`, `custom.traefik.dynamicConfigOptions` | ordo-owned launchd daemon                                |
| home-manager | `custom.nix.injectAccessTokens` (required)                     | sops access-token configuration                          |
| home-manager | `custom.ecmascript.globalPackages`                             | pnpm global install                                      |

## Where to edit

| Change                                                 | File                                                                              |
| ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Host service options                                   | `config/hosts/<host>/host.json`                                                   |
| Host expressions                                       | `config/hosts/<host>/default.nix`                                                 |
| Home ordo options and native expressions               | `config/homes/<person>@<host>.nix`                                                |
| Shared behavior                                        | `nix/common/<name>.nix`, `nix/nixos/<service>.nix`, or `nix/darwin/<service>.nix` |
| Shared home packages or settings                       | `nix/home/<name>.nix`                                                             |
| Install-time host files (do not change on a live host) | `config/hosts/<host>/disko.nix`, `hardware.nix`, or `facter.json`                 |
| Flake outputs                                          | `flake.nix` (repository root)                                                     |

## Deploy and verify

`ordo host deploy <host> [<args>...]` runs deploy-rs from the repository root and adds the `configRoot` override. The host must equal a key in `manifest.hosts`; a macOS hostname such as `m1-mac.local` is not a key. deploy-rs connects as the resolved login account (`hosts.<host>.user.name`, defaulting to `person`), so preflight with `ssh <account>@<host> true`.

For a host's first deploy, follow the stage order in `opentofu/AGENTS.md`. SSH resolves non-local hosts to `<host>.host.<domain>` through the config from `nix/home/ssh.nix`; before that record exists, add a temporary `Host <host>` block with `HostName <address>` to `~/.ssh/config.local`, then remove it once `platform` creates the record. A non-NixOS target needs Nix installed because deploy-rs builds remotely.

1. Preview the activation: `ordo host deploy <host> -- --dry-activate`, or state the exact impact. On Darwin, `--dry-activate` only proves the build; state the activation impact explicitly. Get the user's approval before the real deploy.
2. Deploy: `ordo host deploy <host>`.
3. Verify on the host: check every service the change touches and `tailscale status`. On NixOS, check `systemctl --failed`; on Darwin, check the affected launchd service with `launchctl list | grep <label>` and the active generation with `nix-env -p /nix/var/nix/profiles/system --list-generations`. Report what you observed, not the exit code.

deploy-rs builds remotely and keeps `magicRollback` enabled; leave it that way.

## Validate

Run these from the repository root:

```bash
# Tracked example (the flake default)
nix flake check --all-systems --no-build

# Private config
nix flake check --all-systems --no-build --override-input configRoot path:$PWD/config
nix eval --raw .#nixosConfigurations.<host>.config.system.build.toplevel.drvPath --override-input configRoot path:$PWD/config
nix build --no-link .#nixosConfigurations.<host>.config.system.build.toplevel --override-input configRoot path:$PWD/config
```

For a Darwin host, substitute `darwinConfigurations.<host>` in the `eval` and `build` commands. The `eval` checks evaluation without building; the build catches failures evaluation misses and needs a builder for the host's system. The example hosts are `intel-nixos` and `m1-mac`; omit the override to build the example.

## Traps

- `nix/common/sops.nix` reads `config/secrets/hosts/<host>.yaml` and derives the age key from `~/.ssh/id_<user.name>`; `nix/home/sops.nix` reads `config/secrets/users/<person>.yaml` and derives its age key from `~/.ssh/id_<user.name>`. A new secret file needs a `creation_rules` entry in `config/.sops.yaml`.
- On Darwin, sops activation restarts the agent asynchronously; a launchd service that reads a sops file must wait for it, as the 60-second loops in `nix/darwin/tailscale.nix` and `nix/darwin/traefik.nix` do.

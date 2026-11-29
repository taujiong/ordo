# Nix

`nix/` renders `config/` into NixOS, nix-darwin, and home-manager configurations. The flake defaults `configRoot` to the tracked `path:./config-example`; a private tree is injected with `--override-input configRoot path:$PWD/config`. Because a path input inside the Git repository is filtered through Git, the override is also what makes the ignored private tree visible.

## Wiring

- Modules are collected recursively from `common/`, `nixos/`, `darwin/`, and `home/`; there is no registry. A helper `.nix` file inside those trees is evaluated as a module, so keep helpers outside them.
- `config-example/` is the tracked, sanitized sample and the default `configRoot`; keep it evaluable. When a module starts requiring a new host, home, or secret file, add it to the example in the same change.
- System modules receive `lib` (with `lib.custom`), `manifest`, `configRoot`, `host`, and `user`; home modules receive `host`, `manifest`, `configRoot`, `user`, and home-manager's `lib`, which has no `lib.custom`. `flake.nix` resolves `hosts.<host>.user` against `manifest.users` once, so modules read the merged record; `host` carries no user spec, so `user` is the only source.
- Modules under `nix/` read `config/` through `configRoot`, never a relative path; inside `config/hosts/<host>/`, relative imports such as `./host.json` are normal.
- `config/hosts/<host>/default.nix` imports `host.json` with `lib.modules.importJSON`; the JSON is plain data, so keep `imports`, `mkIf`, and `mkForce` in the Nix file.
- Home-manager runs only for the resolved `user.name` (the login account) and imports `config/homes/<user.person>@<host>.json`; a missing file fails evaluation.
- Never change `system.stateVersion` or `home.stateVersion` on an existing host; copy the value from a host on the same system.

## Where to edit

| Change                                                 | File                                                                              |
| ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Host service options                                   | `config/hosts/<host>/host.json`                                                   |
| Host expressions                                       | `config/hosts/<host>/default.nix`                                                 |
| Shared behavior                                        | `nix/common/<name>.nix`, `nix/nixos/<service>.nix`, or `nix/darwin/<service>.nix` |
| Home packages or settings                              | `config/homes/<person>@<host>.json` or `nix/home/<name>.nix`                      |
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

# ordo

**You describe. Agents declare. Ordo builds.**

Ordo is an agent-driven, declarative build system for a personal homelab:

- You describe what your environment should be.
- Agents translate that intent into declarative state.
- Ordo builds it into a working environment.

## Features

- **Single source of truth.** `config/manifest.yaml` defines hosts, users, home and static settings, and service options once and drives Nix, OpenTofu, and the `ordo` CLI.
- **Generated inputs.** `ordo host deploy` renders `config/nix.json`,
  `config/hosts/<host>/host.json`, and `config/homes/<person>@<host>.json`; config-reading
  `ordo tofu` commands render `config/tofu.json` (`fmt`, `version`, leading flags, and empty
  arguments skip generation). All are generated outputs; never edit them by hand.
- **Agent driven.** The repository documents its own conventions in its `AGENTS.md` files, and `ordo` gives an agent a thin, scriptable interface to Nix and OpenTofu.
- **Declarative.** Desired state lives in `config/` and `tofu/`; commands converge the machines to it instead of mutating them by hand.
- **Reproducible.** Nix flakes and a pnpm workspace pin the toolchain through lockfiles; with the same `config/` inputs, the same repository renders the same environment.

## Quick Start

### Prerequisites

- [Nix](https://nix.dev/install-nix) with [flakes](https://nix.dev/concepts/flakes) enabled.
- [direnv](https://direnv.net/).
- One of the supported systems: `aarch64-darwin`, `aarch64-linux`, `x86_64-darwin`, or `x86_64-linux`.

`config/` is private and Git-ignored. The dev shell and guest bootstrap work without it; a
deploy needs the author's `config/`. The deployment flake is `nix/flake.nix`; it reads the
generated `config/nix.json`, and `ordo host deploy` prepares a temporary tree from the private
`config/`, so it never needs an override.

The devShell provides the rest of the toolchain; use it rather than installing those tools separately.

### Bootstrap

```bash
git clone https://github.com/taujiong/ordo.git
cd ordo
direnv allow
pnpm bootstrap
# Use `pnpm bootstrap --role author` instead when the private config/ is ready.
```

`pnpm bootstrap` installs dependencies, installs the Git hooks, and initializes OpenTofu as a guest: it skips the remote backend and does not read OpenTofu stage secrets. The author variant initializes the remote backend and injects each stage's decrypted secrets; it needs the age key that decrypts every `config/secrets/tofu/<stage>.yaml`.

### Configuration

An **author** restores the private `config/` tree and initializes the remote OpenTofu backend.
A **guest** can run the dev shell and guest bootstrap but cannot deploy.

`config/manifest.yaml` is the only hand-edited manifest. Each host's `nixHostConfigurations`
and its user's `nixHomeConfigurations` entries are sparse; the CLI supplies defaults and
generates the complete Nix and OpenTofu inputs. Host non-service options live under
`nixHostConfigurations.custom.*` (for example `custom.traefik.enable`), host services under
`nixHostConfigurations.services.*` (for example `services.traefik.dynamicConfigOptions`), and
home options under `hosts.<host>.user.nixHomeConfigurations.custom.*`. Defaults:

- Linux defaults: `openssh`, `msmtp`, and `smartd` on; `postgresql`, `restic`, `vaultwarden`,
  `tailscale`, and `traefik` off.
- Darwin defaults: `openssh` on; `tailscale` and `traefik` off.
- Home defaults: `nix.injectAccessTokens` on.

`config/hosts/<host>/default.nix` carries native host settings and imports, including
`(lib.modules.importJSON ./host.json)` as the last import; the home file
`config/homes/<person>@<host>.nix` carries native home settings such as `home.stateVersion` and
is mandatory. `ordo host deploy` writes the generated host module next to it as
`config/hosts/<host>/host.json` and the generated home module as
`config/homes/<person>@<host>.json`. If you rename a host or user, rename the matching
`hosts/<host>/`, `homes/<person>@<host>.nix`, `secrets/hosts/<host>.yaml`, and
`secrets/users/<person>.yaml` too; the next generation writes the new JSON files, the next
secret write applies recipients from the manifest, and the old files can be deleted.

### Secrets

There is no generated `config/.sops.yaml`: recipients are derived from `config/manifest.yaml`
when the CLI writes a secret, and passed directly to sops with `--age`. Each user record
supplies an age X25519 `ageRecipient`; host writes trust the host's resolved user, user writes
trust the user, and tofu writes trust `home.admins`. The Nix sops modules read the target
identity from `~/.ssh/id_<login>` through `sops.age.sshKeyPaths`, so derive host and user
recipients from the SSH public key whose private key is installed there:

```bash
nix shell nixpkgs#ssh-to-age -c ssh-to-age -i ~/.ssh/id_<user>.pub
```

Put the result in `users.<name>.ageRecipient`. The OpenTofu stage files are different: `ordo`
decrypts the invoked stage's file locally with the author's age key, so `home.admins` must
include at least one user whose `ageRecipient` matches the local key that decrypts
`secrets/tofu/<stage>.yaml`. The CLI reads that local key through `sops` (default
`~/.config/sops/age/keys.txt`, or `SOPS_AGE_KEY_FILE`). A standalone key from `age-keygen` is
not read on a host unless you also add `sops.age.keyFile` or `sops.age.keyCmd`.

`ordo host deploy` discovers the host and user Nix sops keys by evaluating the Nix declarations
and generates missing or empty values interactively. Credential-reading `ordo tofu <stage>`
commands use the static `tofuStageDefinitions` bindings. Non-interactive runs fail with the
missing location:key list. A new host or user Nix sops key, or a new tofu credential, needs a
canonical definition in `apps/cli/src/blueprints/secret.ts`; a tofu credential also needs a
binding with its final key name in `tofuStageDefinitions`. The same canonical secret id can be
stored under different final names per consumer. Secret writes merge existing values and write
the target file in place with mode `0600`; changed recipients apply on the next write, or you
can re-encrypt an existing file manually:

```bash
(
  set -euo pipefail
  file=<file>
  tmp="$(mktemp "$file.XXXXXX")"
  trap 'rm -f "$tmp"' EXIT
  sops --config /dev/null decrypt --output-type json "$file" \
    | sops --config /dev/null encrypt --input-type json --output-type yaml \
        --age <recipient1,recipient2> --filename-override "$file" > "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$file"
  trap - EXIT
)
```

An existing `config/.sops.yaml` can be deleted manually.

| File                           | Keys                                                                                                                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `secrets/hosts/<host>.yaml`    | `smtp_password`, `tailscale_auth_key`, `cloudflare_api_token`, `restic_password`, `vaultwarden_admin_token` (only the enabled services require them)                                                                            |
| `secrets/users/<person>.yaml`  | `github_authentication_only_token`                                                                                                                                                                                              |
| `secrets/tofu/foundation.yaml` | `AWS_ACCESS_KEY_ID`, `AWS_ENDPOINT_URL_S3`, `AWS_SECRET_ACCESS_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `SPACESHIP_API_KEY`, `SPACESHIP_API_SECRET`, `TAILSCALE_OAUTH_CLIENT_ID`, `TAILSCALE_OAUTH_CLIENT_SECRET` |
| `secrets/tofu/platform.yaml`   | `AWS_ACCESS_KEY_ID`, `AWS_ENDPOINT_URL_S3`, `AWS_SECRET_ACCESS_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `TAILSCALE_OAUTH_CLIENT_ID`, `TAILSCALE_OAUTH_CLIENT_SECRET`                                              |

Both stage files declare the AWS, Cloudflare, and Tailscale credentials; rotate each credential
in every stage file that uses it. `cloudflare_api_token` and `CLOUDFLARE_API_TOKEN` share one
canonical definition while keeping their existing storage key names.

### Validate

Generate the Nix inputs through the deploy command before evaluating the deployment flake:

```bash
ordo host deploy <host> -- --dry-activate

nix eval --raw \
  path:$PWD/nix#nixosConfigurations.<host>.config.system.build.toplevel.drvPath \
  --override-input configRoot path:$PWD/config
nix eval --raw \
  path:$PWD/nix#darwinConfigurations.<host>.config.system.build.toplevel.drvPath \
  --override-input configRoot path:$PWD/config
```

Use `nixosConfigurations.<host>` for a Linux host and `darwinConfigurations.<host>` for a
Darwin host; a host exists in exactly one of the two attributes. Generation runs before sops
discovery, so the generated files are refreshed even if the later secret check or deploy
fails. Direct `nix eval` does not check that they are current.

The deployment flake has no `checks` output; these evaluations are its validation. OpenTofu
validation generates its own input:

```bash
ordo tofu foundation validate
ordo tofu platform validate
```

Both stages need the private `config/manifest.yaml`; a guest clone without `config/` cannot
generate `tofu.json`, and the pre-commit hook skips validation in that case.

Never commit `config/`. `config/` being Git-ignored is not encryption: the secret discovery
override and the temporary deploy tree copy the config into the world-readable Nix store and the
remote build closure, so every secret file must stay sops ciphertext. Do not run
`git clean -xdf`; it deletes the ignored `config/` tree.

## Explore with an Agent

Ordo is designed to be driven by a coding agent. Point your agent at the repository and describe the outcome. Before a deploy or apply, it shows you the plan or activation impact and stops for approval; afterward it verifies the result on the target or in the affected infrastructure. It will not commit or push unless you explicitly ask.

Try prompts like:

- "Explain the repository layout and how `config/manifest.yaml` drives `nix/` and `tofu/`."
- "Plan a deploy of `<host>`, show me the impact, and walk me through the verification."
- "Plan a change to the `platform` OpenTofu stage and explain the impact before applying."
- "Change the Traefik route for `<service>.<domain>` on `<host>`, then validate the change and show the activation impact."

For the raw command surface, run `ordo --help`.

## License

MIT © 2026 taujiong. See [LICENSE](LICENSE).

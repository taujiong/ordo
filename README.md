# ordo

**You describe. Agents declare. Ordo builds.**

Ordo is an agent-driven, declarative build system for a personal homelab:

- You describe what your environment should be.
- Agents translate that intent into declarative state.
- Ordo builds it into a working environment.

## Features

- **Single source of truth.** `config/manifest.json` defines hosts, users, static settings, and Nix service options once and drives Nix, OpenTofu, and the `ordo` CLI.
- **Agent driven.** The repository documents its own conventions in its `AGENTS.md` files, and `ordo` gives an agent a thin, scriptable interface to Nix and OpenTofu.
- **Declarative.** Desired state lives in `config/` and `opentofu/`; commands converge the machines to it instead of mutating them by hand.
- **Reproducible.** Nix flakes and a pnpm workspace pin the toolchain through lockfiles; with the same `config/` inputs, the same repository renders the same environment.
- **Starting point included.** `config-example/` is a tracked, sanitized configuration with two hosts, two users, and placeholder secrets.

## Quick Start

### Prerequisites

- [Nix](https://nix.dev/install-nix) with [flakes](https://nix.dev/concepts/flakes) enabled.
- [direnv](https://direnv.net/).
- One of the supported systems: `aarch64-darwin`, `aarch64-linux`, or `x86_64-linux`.
- `config/` is optional for the dev shell and guest bootstrap. The deployment flake is
  `nix/flake.nix`; pass `--override-input configRoot path:$PWD/config` (or `config-example`)
  when you evaluate it directly. `ordo host deploy` prepares a temporary tree from the private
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

A **guest** starts from the tracked example; an **author** restores the private `config/` tree and initializes the remote OpenTofu backend.

`config-example/` is the tracked, sanitized contract sample: two hosts (`intel-nixos`,
`m1-mac`), two users (`alice`, `bob`), one optional Traefik route, and placeholder secrets. It
is a valid `configRoot` input for the deployment flake, and a contract change must update it
in the same change. Every Nix service option is explicit in the manifest: the manifest schema
has no defaults, so each host lists its full surface.

To start as a guest, copy it once before `config/` exists, then replace the domain, host names, users, SSH keys, age recipients, hardware placeholder, and every secret file. An author skips the copy and keeps the private tree. If you rename a host or user, rename the matching `hosts/<host>/`, `homes/<person>@<host>.nix`, `secrets/hosts/<host>.yaml`, `secrets/users/<person>.yaml`, and `.sops.yaml` creation rule too. The required secret keys are listed in `config-example/README.md`.

Validate the private tree by evaluating each host's drvPath, for example:
`nix eval --raw path:$PWD/nix#nixosConfigurations.<host>.config.system.build.toplevel.drvPath`
with `--override-input configRoot path:$PWD/config`. Use `darwinConfigurations` for a Darwin
host, and decrypt at least one sops file when you have the matching identity to prove the
recipients work. `ordo host deploy <host>` checks that the host is registered, discovers and
ensures the host and user sops secrets by decrypting their files locally and generating
missing values interactively, then prepares a temporary flake tree with `config/` at
`./config` and runs deploy-rs there. The check needs a local sops identity that decrypts both
files, so a fresh machine needs the age key before its first deploy.

Never commit `config/`, and never put real values or secret plaintext in `config-example/`.
`config/` being Git-ignored is not encryption: the secret discovery override and the temporary
deploy tree copy the config into the world-readable Nix store and the remote build closure, so
every secret file must stay sops ciphertext.

## Explore with an Agent

Ordo is designed to be driven by a coding agent. Point your agent at the repository and describe the outcome. Before a deploy or apply, it shows you the plan or activation impact and stops for approval; afterward it verifies the result on the target or in the affected infrastructure. It will not commit or push unless you explicitly ask.

Try prompts like:

- "Explain the repository layout and how `config/manifest.json` drives `nix/` and `opentofu/`."
- "Plan a deploy of `<host>`, show me the impact, and walk me through the verification."
- "Plan a change to the `platform` OpenTofu stage and explain the impact before applying."
- "Change the Traefik route for `<service>.<domain>` on `<host>`, then validate the change and show the activation impact."

For the raw command surface, run `ordo --help`.

## License

MIT © 2026 taujiong. See [LICENSE](LICENSE).

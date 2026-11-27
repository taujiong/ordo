# ordo

**You describe. Agents declare. Ordo builds.**

Ordo is an agent-driven, declarative build system for a personal homelab:

- You describe what your environment should be.
- Agents translate that intent into declarative state.
- Ordo builds it into a working environment.

## Features

- **Single source of truth.** `config/manifest.json` defines hosts, users, and static settings once and drives Nix, OpenTofu, and the `ordo` CLI.
- **Agent driven.** The repository documents its own conventions in its `AGENTS.md` files, and `ordo` gives an agent a thin, scriptable interface to Nix and OpenTofu.
- **Declarative.** Desired state lives in `config/` and `opentofu/`; commands converge the machines to it instead of mutating them by hand.
- **Reproducible.** A Nix flake and a pnpm workspace pin the toolchain through lockfiles; with the same `config/` inputs, the same repository renders the same environment.

## Quick Start

### Prerequisites

- [Nix](https://nix.dev/install-nix) with [flakes](https://nix.dev/concepts/flakes) enabled.
- [direnv](https://direnv.net/).
- One of the supported systems: `aarch64-darwin`, `aarch64-linux`, or `x86_64-linux`.
- A private `config/` tree at `./config`, which Git ignores: bring your own hosts, users, and secrets; a fresh clone cannot evaluate the flake or deploy until you provide it.

The devShell provides the rest of the toolchain; use it rather than installing those tools separately.

### Bootstrap

```bash
git clone https://github.com/taujiong/ordo.git
cd ordo
# place the private config/ tree at ./config before direnv allow
direnv allow
pnpm bootstrap
ordo workspace status
```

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

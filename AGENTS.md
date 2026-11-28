# AGENTS.md

Ordo is a personal, agent-driven homelab, not a product. `config/` is the desired state; `nix/` renders it into NixOS, nix-darwin, and home-manager configurations; `opentofu/` manages the registrar nameservers, Cloudflare DNS, and the Tailscale tailnet; `apps/cli/` provides the `ordo` CLI. Keep site-specific values in `config/`; the rest of the tree stays generic.

## Map

Read the mapped file before editing; the narrowest file that establishes the pattern is enough.

| Task                                                          | Read                 |
| ------------------------------------------------------------- | -------------------- |
| Understand the system, or change `config/manifest.json`       | this file            |
| Change Nix config, host data, or home data; deploy a host     | `nix/AGENTS.md`      |
| Change infrastructure, DNS, or tailnet; run OpenTofu          | `opentofu/AGENTS.md` |
| Add or change a workspace capability (CLI command or service) | `apps/cli/AGENTS.md` |

## Workflow

1. Make the smallest change that completes the task; leave unrelated code alone.
2. Track new `.nix` files under `nix/` with `git add --intent-to-add`: the flake is Git-filtered, so Nix cannot see them otherwise. `apps/` and `opentofu/` read the working tree directly.
3. Plan or preview the change; show the plan or activation impact and get explicit approval before any `deploy` or `apply`.
4. Verify the change after a deploy or apply; report what you observed, not the exit code.
5. Update agent-facing docs in the same change when commands, layout, or conventions change.

## Config contract

`config/manifest.json` is the source of truth for hosts, users, and static settings. Its schema is `ManifestSchema` in `apps/cli/src/services/manifest.ts`, and its relational checks are in `apps/cli/src/utils/manifest.ts`; change them and the consumers together.

- `config/hosts/<host>/`: `default.nix` plus what it imports; host service options live in `host.json`.
- `config/homes/<person>@<host>.json`: home-manager settings for the host's resolved user; mandatory.
- `config/secrets/{hosts,users,providers}/<name>.yaml`: SOPS-encrypted values; `users/` uses the person key, the other directories the host or provider name. `config/.sops.yaml` holds the recipients and creation rules. `ordo secret decrypt <id>` reads an id relative to `config/secrets/` (`.yaml` optional) and prints the decrypted map as JSON.
- `manifest.hosts.<host>.user` selects a `manifest.users` entry with `person`; `name` and `email` override the login account and contact address and default to `person` and the person's email. `authorizedUsers` only adds SSH keys to a host's account.

`config/` is private and gitignored: keep it out of Git and never force-add it. Never store secret plaintext in `config/`: every `configRoot` override, including the one `ordo host deploy` adds, copies the tree into the world-readable Nix store and the remote-build closure, so secret material must stay ciphertext.

## Rules

- Leave Git history, refs, remotes, pull requests, and working-tree changes to the user; act only when the user explicitly asks for that exact action in the current request. An approved plan or a request to start work is not commit approval: stage or mark intent-to-add only what evaluation or hook validation needs, then report the diff.
- Read secrets with `ordo secret decrypt <id>` only when the user asks; never copy its output into files, commits, logs, or messages.
- Add a dependency, tool, directory, or abstraction only after a concrete need appears and the user approves.
- Dependency and toolchain versions are human-decided; change them only when asked.
- Write docs and comments in English: precise, formal, imperative, concise. Comments explain the non-obvious why and stay within 100 characters per line.

## Verify

`lefthook run pre-commit` covers formatting, lint, tests, and `tofu validate`; its file checks see only staged paths, and it does not evaluate Nix. For a `nix/` or `config/` change, run the flake check and, for a host change, the host build, both described in `nix/AGENTS.md`.

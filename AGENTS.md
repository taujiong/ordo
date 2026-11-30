# AGENTS.md

Ordo is a personal, agent-driven homelab, not a product. `config/` is the desired state; `config-example/` is its tracked, sanitized reference; `nix/` renders it into NixOS, nix-darwin, and home-manager configurations; `opentofu/` manages the registrar nameservers, Cloudflare DNS, and the Tailscale tailnet; `apps/cli/` provides the `ordo` CLI. Keep site-specific values in `config/`; the rest of the tree stays generic.

## Map

Read the mapped file before editing; the narrowest file that establishes the pattern is enough.

| Task                                                                              | Read                 |
| --------------------------------------------------------------------------------- | -------------------- |
| Understand the system, change `config/manifest.json`, or update `config-example/` | this file            |
| Change Nix config, host data, or home data; deploy a host                         | `nix/AGENTS.md`      |
| Change infrastructure, DNS, or tailnet; run OpenTofu                              | `opentofu/AGENTS.md` |
| Add or change a workspace capability (CLI command or service)                     | `apps/cli/AGENTS.md` |

## Workflow

1. Make the smallest change that completes the task; leave unrelated code alone.
2. Track new files under `nix/` and `config-example/` with `git add --intent-to-add`: the flake is Git-filtered, so Nix cannot see them otherwise. `apps/` and `opentofu/` read the working tree directly.
3. Plan or preview the change; show the plan or activation impact and get explicit approval before any `deploy` or `apply`.
4. Verify the change after a deploy or apply; report what you observed, not the exit code.
5. Update agent-facing docs in the same change when commands, layout, or conventions change.

## Config contract

`config/manifest.json` is the source of truth for hosts, users, static settings, and Nix service options. Its schema and pure data model live in `apps/cli/src/models/manifest.ts`; the Nix option schemas live in `apps/cli/src/models/nix.ts`. `ManifestService` exposes manifest reading and reference validation separately: `manifest` reads and decodes the file, while `validate` checks references across the whole manifest. Commands then call `HostService.validate` for the target or selected hosts, so the host arguments only select which hosts get file checks; `host deploy` checks references plus its target's files, and `host validate` checks references plus every host's files, or only the listed hosts when given.

- `config/hosts/<host>/`: `default.nix` plus what it imports, and the native NixOS or nix-darwin settings that are not manifest data.
- `config/homes/<person>@<host>.nix`: native home-manager settings for the host's resolved user, such as `home.stateVersion`; mandatory. Home `custom.*` options live in the manifest.
- `manifest.hosts.<host>.nixSystemConfigurations` and `manifest.hosts.<host>.user.nixHomeConfigurations` hold every ordo `custom.*` option. The schema has no defaults: each host lists the full surface its system supports, and `system` selects `NixOSSchema` or `DarwinSchema`. `HomeManagerSchema` covers the home options. A vitest (`apps/cli/src/utils/nix-schema.test.ts`) compares these schemas with the evaluated Nix option trees.
- `internal.*` options (currently `internal.restic`) are module-internal and are configured from a host's `default.nix` or the service modules, never from the manifest.
- `config/secrets/{hosts,users,providers}/<name>.yaml`: SOPS-encrypted values; `users/` uses the person key, the other directories the host or provider name. `config/.sops.yaml` holds the recipients and creation rules. `ordo secret decrypt <id>` reads an id relative to `config/secrets/` (`.yaml` optional) and prints the decrypted map as JSON.
- `manifest.hosts.<host>.user` selects a `manifest.users` entry with `person`; `name` and `email` override the login account and contact address and default to `person` and the person's email. `authorizedUsers` only adds SSH keys to a host's account. `Manifest.users` is the shared registry; the CLI keeps `Host.user` as the raw selection and `flake.nix` resolves the defaults during evaluation. Host and user keys are lowercase identifiers of at most 12 characters; `hosts.<host>.user.name` is a Linux login account of at most 32 characters.
- `ordo host validate [<hosts>...]` checks manifest resolution and the required host `default.nix`, home Nix, and secret files. With no hosts it validates every host. It prints a pretty-printed JSON issue envelope on stdout and fails with exit code 1; success is silent. Manifest issues use `<workspace>/config/manifest.json#<dotted path>`; file issues use absolute paths.

`config/` is private and gitignored: keep it out of Git and never force-add it. Never store secret plaintext in `config/`: every `configRoot` override, including the one `ordo host deploy` adds, copies the tree into the world-readable Nix store and the remote-build closure, so secret material must stay ciphertext.

`config-example/` is the tracked, public counterpart: a sanitized two-host, two-user sample with placeholder secrets. It is the flake's default `configRoot` and must stay schema-valid and Nix-evaluable. When a manifest field, required file, or secret layout changes, update the example in the same change and run `pnpm exec vitest run --coverage` plus `nix flake check --all-systems --no-build`. Never put real values, secret plaintext, or private keys in it.

## Rules

- Leave Git history, refs, remotes, pull requests, and working-tree changes to the user; act only when the user explicitly asks for that exact action in the current request. An approved plan or a request to start work is not commit approval: stage or mark intent-to-add only what evaluation or hook validation needs, then report the diff.
- Treat `config-example/` as public: no real names, domains, keys, or secret plaintext.
- Read secrets with `ordo secret decrypt <id>` only when the user asks; never copy its output into files, commits, logs, or messages.
- Add a dependency, tool, directory, or abstraction only after a concrete need appears and the user approves.
- Dependency and toolchain versions are human-decided; change them only when asked.
- Write docs and comments in English: precise, formal, imperative, concise. Comments explain the non-obvious why and stay within 100 characters per line.

## Verify

`lefthook run pre-commit` covers formatting, lint, tests, and `tofu validate`; its file checks see only staged paths, and it does not evaluate Nix. For a `nix/`, `config/`, or `config-example/` change, run the flake check and, for a host change, the host build, both described in `nix/AGENTS.md`. The flake defaults to `config-example`; add `--override-input configRoot path:$PWD/config` to check the private tree.

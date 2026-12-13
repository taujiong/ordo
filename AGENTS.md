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
2. Track new files with `git add --intent-to-add` when a Git-filtered evaluation must see
   them. The root dev flake is Git-filtered. `ordo host deploy`, `path:$PWD/nix`, the prepared
   deploy tree, `config-example/`, `apps/`, and `opentofu/` read the working tree directly.
3. Plan or preview the change; show the plan or activation impact and get explicit approval before any `deploy` or `apply`.
4. Verify the change after a deploy or apply; report what you observed, not the exit code.
5. Update agent-facing docs in the same change when commands, layout, or conventions change.

## Config contract

`config/manifest.json` is the source of truth for hosts, users, static settings, and Nix
service options. Its schema and decoded model live in `apps/cli/src/models/manifest.ts`;
the Nix option schemas live in `apps/cli/src/models/nix.ts`. The CLI reads the manifest to
resolve `ordo host deploy` host names and, for deploy, the host and user records it uses
to discover sops secrets. It validates manifest-internal user references at parse time:
every `hosts.<host>.user.person` and every `users.<user>.authorizedUsers` entry must name
a `users` key. It does not validate host files.

- `config/hosts/<host>/`: `default.nix` plus what it imports, and the native NixOS or nix-darwin settings that are not manifest data.
- `config/homes/<person>@<host>.nix`: native home-manager settings for the host's resolved user, such as `home.stateVersion`; mandatory. Home `custom.*` options live in the manifest.
- `manifest.hosts.<host>.nixSystemConfigurations` and `manifest.hosts.<host>.user.nixHomeConfigurations` hold every ordo `custom.*` option. The manifest schema (`apps/cli/src/models/nix.ts`) has no defaults: each host lists the full surface its system supports, and `system` selects the NixOS or Darwin surface. `HomeManagerSchema` covers the home options. Keep the CLI schema in sync with `nix/` by hand when an option changes.
- `internal.*` options (currently `internal.restic`) are module-internal and are configured from a host's `default.nix` or the service modules, never from the manifest.
- `config/secrets/{hosts,users,tofu}/<name>.yaml`: SOPS-encrypted values; `hosts/` uses the host name, `users/` the person, and `tofu/` the stage. `config/.sops.yaml` holds the recipients and creation rules. Read a file with `sops --config config/.sops.yaml decrypt --output-type json config/secrets/<id>.yaml`.
- `ordo host deploy` evaluates the Nix sops declarations to discover the host and user keys it needs; credential-reading `ordo tofu <stage>` commands use the static `tofuStageDefinitions` map in `apps/cli/src/blueprints/tofu.ts`. Both generate and write missing or empty values interactively from the definitions in `apps/cli/src/blueprints/secret.ts`. Non-interactive runs fail with the missing file:key list. A new host or user Nix sops key, or a new tofu credential, needs a definition there; a tofu credential also needs its key in `tofuStageDefinitions`. The CLI never manages creation rules.
- `manifest.hosts.<host>.user` selects a `manifest.users` entry with `person`; `name` and
  `email` override the login account and contact address and default to `person` and the
  person's email. `authorizedUsers` only adds SSH keys to a host's account. `nix/flake.nix`
  resolves the defaults during evaluation. Host and user record keys,
  `hosts.<host>.user.person`, `hosts.<host>.user.name`, `users.<user>.authorizedUsers`
  entries, and `manifest.static.smtp.user` are lowercase identifiers of at most 12 characters.

`config/` is private and gitignored: keep it out of Git and never force-add it. Never store
secret plaintext in `config/`: the secret discovery override and the temporary deploy tree
copy it into the world-readable Nix store and the remote-build closure, so secret material
must stay ciphertext.

`config-example/` is the tracked, public counterpart: a sanitized two-host, two-user sample
with placeholder secrets. It is a valid `configRoot` input for `nix/flake.nix`, whose default
is its sibling `./config`; keep the example Nix-evaluable. When a manifest field, required
file, or secret layout changes, update the example in the same change and run
`pnpm exec vitest run --coverage` plus the deployment validation below. Never put real
values, secret plaintext, or private keys in it.

## Rules

- Leave Git history, refs, remotes, pull requests, and working-tree changes to the user; act only when the user explicitly asks for that exact action in the current request. An approved plan or a request to start work is not commit approval: stage or mark intent-to-add only what evaluation or hook validation needs, then report the diff.
- Treat `config-example/` as public: no real names, domains, keys, or secret plaintext.
- Read secrets with `sops --config config/.sops.yaml decrypt --output-type json <file>` only when the user asks; never copy its output into files, commits, logs, or messages.
- Add a dependency, tool, directory, or abstraction only after a concrete need appears and the user approves.
- Dependency and toolchain versions are human-decided; change them only when asked.
- Write docs and comments in English: precise, formal, imperative, concise. Comments explain the non-obvious why and stay within 100 characters per line.

## Verify

`lefthook run pre-commit` covers formatting, lint, tests, and `tofu validate`; its file checks
see only staged paths, and it does not evaluate Nix. For a `nix/`, `config/`, or
`config-example/` change, run `nix flake check --all-systems --no-build` for the root dev shell
and evaluate the host drvPaths described in `nix/AGENTS.md`, using `--override-input configRoot
path:$PWD/config` (or `config-example` for the sample). The deployment flake has no `checks`
output, so evaluation is its validation gate.

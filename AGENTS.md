# AGENTS.md

Ordo is a personal, agent-driven homelab, not a product. `config/manifest.yaml` is the
desired state; `nix/` renders it into NixOS, nix-darwin, and home-manager configurations;
`opentofu/` manages the registrar nameservers, Cloudflare DNS, and the Tailscale tailnet;
`apps/cli/` provides the `ordo` CLI. Keep site-specific values in `config/`; the rest of the
tree stays generic.

## Map

Read the mapped file before editing; the narrowest file that establishes the pattern is enough.

| Task                                                          | Read                 |
| ------------------------------------------------------------- | -------------------- |
| Understand the system or change `config/manifest.yaml`        | this file            |
| Change Nix config, host data, or home data; deploy a host     | `nix/AGENTS.md`      |
| Change infrastructure, DNS, or tailnet; run OpenTofu          | `opentofu/AGENTS.md` |
| Add or change a workspace capability (CLI command or service) | `apps/cli/AGENTS.md` |

## Workflow

1. Make the smallest change that completes the task; leave unrelated code alone.
2. Track new files with `git add --intent-to-add` when a Git-filtered evaluation must see
   them. The root dev flake is Git-filtered. `ordo host deploy`, `path:$PWD/nix`, the prepared
   deploy tree, `apps/`, and `opentofu/` read the working tree directly.
3. Plan or preview the change; show the plan or activation impact and get explicit approval before any `deploy` or `apply`.
4. Verify the change after a deploy or apply; report what you observed, not the exit code.
5. Update agent-facing docs in the same change when commands, layout, or conventions change.

## Config contract

`config/manifest.yaml` is the source of truth for hosts, users, home and static settings, and
service options. Its source schema and decoded model live in `apps/cli/src/models/manifest.ts`; the
platform schemas and their defaults live in `apps/cli/src/blueprints/nix.ts`
(`NixLinuxConfigurationSchema`, `NixDarwinConfigurationSchema`, and
`NixHomeManagerConfigurationSchema`). The CLI reads the
manifest to resolve `ordo host deploy` host names, to render the generated JSON inputs and
`config/.sops.yaml`, and, for deploy, to discover the sops secrets. It validates
manifest-internal references at parse time: every `hosts.<host>.user.person`, every
`users.<user>.authorizedUsers` entry, and every `home.admins` entry must name an existing record.
It does not validate host files.

- `config/hosts/<host>/`: `default.nix` plus what it imports, including the generated `./host.json` via `(lib.modules.importJSON ./host.json)` as the last `imports` entry, and the native NixOS or nix-darwin settings that are not manifest data.
- `config/homes/<person>@<host>.nix`: native home-manager settings for the host's resolved user, such as `home.stateVersion`; mandatory. Generated home options come from `hosts.<host>.user.nixHomeConfigurations.custom.*` and live in `config/homes/<person>@<host>.json`.
- `config/manifest.yaml` `hosts.<host>.nixHostConfigurations` entries are sparse, and so are
  `hosts.<host>.user.nixHomeConfigurations` entries; each host's `system` selects the platform
  schema, so a host can only carry the services its platform supports. Host non-service options
  live under `nixHostConfigurations.custom.*`, host services under
  `nixHostConfigurations.services.*`, and home options under
  `hosts.<host>.user.nixHomeConfigurations.custom.*`. The schemas supply defaults (Linux enables
  `openssh`, `msmtp`, and `smartd`; Darwin enables `openssh`; the remaining services and flags
  default off; home enables `nix.injectAccessTokens`). Traefik splits into
  `nixHostConfigurations.custom.traefik.enable` and native
  `nixHostConfigurations.services.traefik.dynamicConfigOptions` in the manifest. The renderer
  expands the full platform surface into the generated host and home modules, so Nix always
  receives explicit values. Keep the CLI schema in sync with `nix/` by hand when an option
  changes.
- `config/nix.json`, `config/hosts/<host>/host.json`, `config/homes/<person>@<host>.json`,
  `config/tofu.json`, and `config/.sops.yaml` are generated inputs written with normal
  permissions, not source; do not edit them by hand. `ordo host deploy` writes the Nix inputs
  and `config/.sops.yaml` before sops discovery; `ordo tofu` writes `config/tofu.json` and
  `config/.sops.yaml` before commands that read configuration. `nix.json` holds `home.timeZone`,
  `static`, and the per-host `name`/`system`/`fqdn`/`mailFrom`/resolved `user`; the host and
  home modules hold the expanded `custom.*` surface and the native Traefik dynamic config.
  `tofu.json` holds `network.domain`, the host keys, and the precomputed
  `tailscale.exitNodes`. `.sops.yaml` holds an age anchor for every user and creation rules for
  hosts, tofu files, and users.
- `internal.*` options (currently `internal.restic`) are module-internal and are configured from a host's `default.nix` or the service modules, never from the manifest.
- `config/secrets/{hosts,users,tofu}/<name>.yaml`: SOPS-encrypted values; `hosts/` uses the host name, `users/` the person, and `tofu/` the stage. `config/.sops.yaml` is generated from the manifest: every user contributes an age anchor from `ageRecipient`, host rules use `hosts.<host>.user.person`, user rules use that user, and the tofu wildcard rule uses `home.admins`. Read a file with `sops --config config/.sops.yaml decrypt --output-type json config/secrets/<id>.yaml`.
- `ordo host deploy` evaluates the Nix sops declarations to discover the host and user keys it needs; credential-reading `ordo tofu <stage>` commands use the static `tofuStageDefinitions` map in `apps/cli/src/blueprints/tofu.ts`. Both generate and write missing or empty values interactively from the definitions in `apps/cli/src/blueprints/secret.ts`. Non-interactive runs fail with the missing file:key list. A new host or user Nix sops key, or a new tofu credential, needs a definition there; a tofu credential also needs its key in `tofuStageDefinitions`. `SecretService.generateConfig` writes only `config/.sops.yaml`; it does not re-encrypt existing secret files, so run `sops --config config/.sops.yaml updatekeys <file>` on them after changing recipients.
- `manifest.hosts.<host>.user` selects a `manifest.users` entry with `person`; `name` and
  `email` override the login account and contact address and default to `person` and the
  person's email. Each user record requires `email`, `sshPublicKey`, its age X25519
  `ageRecipient`, and `authorizedUsers`; `home.admins` is a non-empty list of users trusted for
  `secrets/tofu/` files. `authorizedUsers` adds SSH keys to a host's account; the manifest model resolves
  them into `authorizedSshKeys` in `nix.json`. Host and user record keys,
  `hosts.<host>.user.person`, `hosts.<host>.user.name`, `users.<user>.authorizedUsers`
  entries, `home.admins` entries, and `manifest.static.smtp.user` are lowercase identifiers of
  at most 12 characters.

`config/` is private and gitignored: keep it out of Git and never force-add it. Never store
secret plaintext in `config/`: the secret discovery override and the temporary deploy tree
copy it into the world-readable Nix store and the remote-build closure, so secret material
must stay ciphertext.

There is no tracked example configuration. A future `ordo` command may generate a starter
`config/`; until then, create `manifest.yaml`, the host/home files, and the sops files from the
contract described here.

## Rules

- Leave Git history, refs, remotes, pull requests, and working-tree changes to the user; act only when the user explicitly asks for that exact action in the current request. An approved plan or a request to start work is not commit approval: stage or mark intent-to-add only what evaluation or hook validation needs, then report the diff.
- Read secrets with `sops --config config/.sops.yaml decrypt --output-type json <file>` only when the user asks; never copy its output into files, commits, logs, or messages.
- Add a dependency, tool, directory, or abstraction only after a concrete need appears and the user approves.
- Dependency and toolchain versions are human-decided; change them only when asked.
- Write docs and comments in English: precise, formal, imperative, concise. Comments explain the non-obvious why and stay within 100 characters per line.

## Verify

`lefthook run pre-commit` covers formatting, lint, tests, and `tofu validate`; its file checks
see only staged paths, and it does not evaluate Nix. For a `nix/`, `config/`, or generated
input change, run `nix flake check --all-systems --no-build` for the root dev shell and
evaluate the host drvPaths described in `nix/AGENTS.md`, using `--override-input configRoot
path:$PWD/config` after regenerating `config/nix.json`, `config/hosts/<host>/host.json`, and
`config/homes/<person>@<host>.json`, and `config/.sops.yaml` through a `ordo host deploy` preview. The deployment
flake has no `checks` output, so evaluation is its validation gate.

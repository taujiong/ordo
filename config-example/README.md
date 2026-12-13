# Example configuration

This directory is a tracked, sanitized template for `config/`. It contains no real
hosts, keys, domains, or secrets. Never put personal data or secret plaintext here.

## Use it

Copy it once, before `config/` exists:

```bash
[ -e config ] && { echo 'config/ already exists'; exit 1; }
cp -a config-example config
```

Then replace every placeholder before deploying:

- `manifest.json`: domain, SMTP host and user, host names, user names, emails, SSH keys.
- If you rename a host or user, rename the matching paths too: `hosts/<host>/`,
  `homes/<person>@<host>.nix`, `secrets/hosts/<host>.yaml`,
  `secrets/users/<person>.yaml`, and the matching `creation_rules` entries in
  `.sops.yaml`.
- `manifest.json` carries every `custom.*` option: `hosts.<host>.nixSystemConfigurations`
  for system services and `hosts.<host>.user.nixHomeConfigurations` for home
  options. Every option is required and the manifest schema has no defaults, so each host
  lists the full surface its system supports: `openssh`, `tailscale`, and
  `traefik` on both systems, plus `msmtp`, `smartd`, `postgresql`, and
  `vaultwarden` on NixOS. Native NixOS, nix-darwin, and home-manager settings
  belong in `hosts/<host>/default.nix` or `homes/<person>@<host>.nix`; the home
  `.nix` file is mandatory but carries only native settings such as
  `home.stateVersion`.
- `.sops.yaml`: the Nix sops modules read the target identity from
  `~/.ssh/id_<login>` through `sops.age.sshKeyPaths`, so derive host and user
  recipients from the SSH public key whose private key is installed there:

  ```bash
  nix shell nixpkgs#ssh-to-age -c ssh-to-age -i ~/.ssh/id_alice.pub
  ```

  The OpenTofu stage files are different: `ordo` decrypts the invoked stage's
  file locally with the author's age key, so use that recipient for
  `secrets/tofu/<stage>.yaml`.
  The CLI reads that local key through `sops` (default
  `~/.config/sops/age/keys.txt`, or `SOPS_AGE_KEY_FILE`). A standalone key from
  `age-keygen` is not read on a host unless you also add `sops.age.keyFile` or
  `sops.age.keyCmd`.

- `hosts/intel-nixos/hardware.nix`: the placeholder root filesystem and boot loader.
- `secrets/`: replace every placeholder file with sops ciphertext, for example:

  ```bash
  sops --config config/.sops.yaml --encrypt --in-place config/secrets/hosts/intel-nixos.yaml
  ```

  The keys below are the required contract; the example enables the services
  that read them. `ordo host deploy` discovers host and user keys by evaluating
  the Nix sops declarations, then prepares a temporary flake tree from `config/`.
  Credential-reading `ordo tofu <stage>` commands use the static
  `tofuStageDefinitions` map in `apps/cli/src/blueprints/tofu.ts`. Both generate
  missing or empty values interactively from the definitions in
  `apps/cli/src/blueprints/secret.ts`.
  Non-interactive runs fail with the missing list. A new tofu credential needs a
  definition there and an entry in `tofuStageDefinitions` in the same change.

After editing, evaluate the host drvPaths with the private tree:

```bash
nix eval --raw \
  path:$PWD/nix#nixosConfigurations.intel-nixos.config.system.build.toplevel.drvPath \
  --override-input configRoot path:$PWD/config
nix eval --raw \
  path:$PWD/nix#darwinConfigurations.m1-mac.config.system.build.toplevel.drvPath \
  --override-input configRoot path:$PWD/config
```

To validate this example instead, replace each override with
`path:$PWD/config-example`. The deployment flake has no `checks` output; these
evaluations are its validation.

## Required secret keys

| File                             | Keys                                                                 |
| -------------------------------- | -------------------------------------------------------------------- |
| `secrets/hosts/intel-nixos.yaml` | `smtp_password`, `tailscale_auth_key`, `cloudflare_api_token`        |
| `secrets/hosts/m1-mac.yaml`      | `tailscale_auth_key`                                                 |
| `secrets/users/alice.yaml`       | `github_authentication_only_token`                                   |
| `secrets/users/bob.yaml`         | `github_authentication_only_token`                                   |
| `secrets/tofu/foundation.yaml`   | `AWS_ACCESS_KEY_ID`, `AWS_ENDPOINT_URL_S3`, `AWS_SECRET_ACCESS_KEY`, |
|                                  | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`,                     |
|                                  | `SPACESHIP_API_KEY`, `SPACESHIP_API_SECRET`,                         |
|                                  | `TAILSCALE_OAUTH_CLIENT_ID`, `TAILSCALE_OAUTH_CLIENT_SECRET`         |
| `secrets/tofu/platform.yaml`     | `AWS_ACCESS_KEY_ID`, `AWS_ENDPOINT_URL_S3`, `AWS_SECRET_ACCESS_KEY`, |
|                                  | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`,                     |
|                                  | `TAILSCALE_OAUTH_CLIENT_ID`, `TAILSCALE_OAUTH_CLIENT_SECRET`         |

Both stage files declare the AWS, Cloudflare, and Tailscale credentials; rotate each
credential in every stage file that uses it.

Only the NixOS host runs `msmtp`, so only `intel-nixos` needs `smtp_password`. The
tracked example enables OpenSSH and Tailscale on both hosts and Traefik, msmtp, and
smartd on `intel-nixos`; PostgreSQL and Vaultwarden stay disabled.

## Keep it current

`config-example/` is part of the repository contract. When `config/manifest.json`, the
required config files, or the secret layout changes, update this directory in the same
change and run the evaluations above. The example is intentionally small: two hosts, two
users, one optional web route.

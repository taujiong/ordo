# OpenTofu

`tofu/` holds two independent root modules with separate state, both reading the generated `config/tofu.json` directly. `foundation` manages resources that must exist before any host; `platform` manages resources that require every manifest host in the tailnet. It enables exit-node routes only for the hosts listed in `tailscale.exitNodes`, which the renderer derives from `services.tailscale` in `config/manifest.yaml`; removing a host from that list removes its exit-node route resource on the next apply.

The Cloudflare zone for `network.domain` must exist before the first `foundation` apply; `foundation` points the registrar at the zone's nameservers. Apply `foundation` before the first host deploy, and apply `platform` only after every manifest host has joined the tailnet.

## Workflow

Use `ordo tofu <stage> ...` for `plan`, `apply`, and every command that reads state or providers: it runs in `tofu/<stage>` and decrypts `config/secrets/tofu/<stage>.yaml` into the child environment. Keep provider blocks empty. Initialize the backend once with `ordo workspace bootstrap --role author` (or `pnpm bootstrap --role author`) before the first state command; the default `pnpm bootstrap` initializes as a guest and skips the backend. The CLI needs an age key that decrypts the stage file, and the backend needs the `ordo` S3 bucket and its credentials; both are external to this repository.

1. Validate with `ordo tofu <stage> validate`: it generates `config/tofu.json` first, needs an initialized `.terraform/` (the default guest bootstrap is enough) but no credentials. The pre-commit hook uses the same command but skips it when `config/manifest.yaml` is absent, as in a guest clone. A manifest-only change does not trigger the hook because `config/` is Git-ignored; run `ordo tofu <stage> validate` manually after changing `config/manifest.yaml`.
2. Plan with `ordo tofu <stage> plan` (the backend must be author-initialized); review the plan.
3. After explicit approval, apply with `ordo tofu <stage> apply`; add `-- -auto-approve` in a non-interactive session, because OpenTofu prompts.
4. Verify the resources the change affects: DNS answers, the device and its key in Tailscale, or the ACL policy in the admin console. Rerun `plan` and expect no changes.

## Traps

- `foundation` sets `acls_externally_managed_on = true` and writes `tailscale_acl` with `overwrite_existing_content = true`; the next apply replaces a console edit, so change policy in `foundation/tailscale.tf`.
- Every host in `config/manifest.yaml` must be a tailnet device whose short hostname equals its manifest key before `platform` runs; a `.local` name or an FQDN does not match. On a non-Nix-managed client, set the name with `tailscale up --hostname=<host>`, authenticate, then rerun `platform`.
- Share facts between stages through `config/tofu.json` or a provider data source, never through another stage's state.
- There is no generated `config/.sops.yaml`: `home.admins` supplies the age recipients for every `config/secrets/tofu/*.yaml` write and the CLI passes them with `--age`. Changed recipients apply when a file is next written; to re-encrypt an existing file immediately, decrypt it and re-encrypt with the new `--age` recipients into the same path. Existing `config/.sops.yaml` files can be deleted manually.
- State has no backup, versioning, or encryption configured here; recovery is by re-import, so get the user's approval before adding them.
- Keep the tailnet flat: change grants, tags, or exit-node policy only after the user explicitly approves.
- In Cloudflare, OpenTofu manages only `<host>.host.<domain>` A records; wildcard and service DNS are managed outside this repository, so stop and ask before adding any other record.

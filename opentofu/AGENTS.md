# OpenTofu

`opentofu/` holds two independent root modules with separate state, both reading `config/manifest.json` directly. `foundation` manages resources that must exist before any host; `platform` manages resources that require every manifest host in the tailnet. It enables exit-node routes only for hosts whose `hosts.<host>.nixSystemConfigurations.tailscale.advertiseExitNode` is true; setting the flag to false removes the host's exit-node route resource on the next apply.

The Cloudflare zone for `static.network.domain` must exist before the first `foundation` apply; `foundation` points the registrar at the zone's nameservers. Apply `foundation` before the first host deploy, and apply `platform` only after every manifest host has joined the tailnet.

## Workflow

Use `ordo tofu <stage> ...` for `plan`, `apply`, and every command that reads state or providers: it runs in `opentofu/<stage>` and decrypts `config/secrets/providers/opentofu.yaml` into the child environment. Keep provider blocks empty. Initialize the backend once with `ordo workspace bootstrap --role author` (or `pnpm bootstrap --role author`) before the first state command; the default `pnpm bootstrap` initializes as a guest and skips the backend. The CLI needs an age key that decrypts the provider file, and the backend needs the `ordo` S3 bucket and its credentials; both are external to this repository.

1. Validate with `tofu -chdir=opentofu/<stage> validate`: it needs an initialized `.terraform/` (the default guest bootstrap is enough) but no credentials.
2. Plan with `ordo tofu <stage> plan` (the backend must be author-initialized); review the plan.
3. After explicit approval, apply with `ordo tofu <stage> apply`; add `-- -auto-approve` in a non-interactive session, because OpenTofu prompts.
4. Verify the resources the change affects: DNS answers, the device and its key in Tailscale, or the ACL policy in the admin console. Rerun `plan` and expect no changes.

## Traps

- `foundation` sets `acls_externally_managed_on = true` and writes `tailscale_acl` with `overwrite_existing_content = true`; the next apply replaces a console edit, so change policy in `foundation/tailscale.tf`.
- Every host in `config/manifest.json` must be a tailnet device whose short hostname equals its manifest key before `platform` runs; a `.local` name or an FQDN does not match. On a non-Nix-managed client, set the name with `tailscale up --hostname=<host>`, authenticate, then rerun `platform`.
- Share facts between stages through `config/manifest.json` or a provider data source, never through another stage's state.
- State has no backup, versioning, or encryption configured here; recovery is by re-import, so get the user's approval before adding them.
- Keep the tailnet flat: change grants, tags, or exit-node policy only after the user explicitly approves.
- In Cloudflare, OpenTofu manages only `<host>.host.<domain>` A records; wildcard and service DNS are managed outside this repository, so stop and ask before adding any other record.

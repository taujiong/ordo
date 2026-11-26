provider "tailscale" {}

resource "tailscale_tailnet_settings" "main" {
  acls_externally_managed_on = true
  devices_approval_on        = false
  devices_auto_updates_on    = false
  devices_key_duration_days  = 180
  users_approval_on          = true
  https_enabled              = false
}

resource "tailscale_acl" "main" {
  acl = jsonencode({
    grants = [
      {
        src = ["*"]
        dst = ["*"]
        ip  = ["*"]
      },
    ]
    ssh = [
      {
        action = "check"
        src    = ["autogroup:member"]
        dst    = ["autogroup:self"]
        users  = ["autogroup:nonroot", "root"]
      },
    ]
    tagOwners = {
      "tag:ordo" = ["autogroup:admin"]
    }
  })

  overwrite_existing_content = true
}

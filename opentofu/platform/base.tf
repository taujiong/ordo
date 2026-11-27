terraform {
  required_version = "= 1.13.9"

  # The skip_* flags and use_path_style are required by the S3-compatible endpoint.
  backend "s3" {
    bucket = "ordo"
    key    = "opentofu/platform/terraform.tfstate"
    region = "auto"

    skip_credentials_validation = true
    skip_metadata_api_check     = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_s3_checksum            = true
    use_path_style              = true
    use_lockfile                = true
  }

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "= 5.29.0"
    }
    tailscale = {
      source  = "tailscale/tailscale"
      version = "= 0.30.0"
    }
  }
}

locals {
  manifest = jsondecode(file("${path.module}/../../config/manifest.json"))
  hosts    = local.manifest.hosts
  domain   = local.manifest.static.network.domain

  # Tailscale assigns one IPv4 address per device. Cloudflare needs that address
  # as the A record content, so a missing or duplicate address fails during plan.
  host_ipv4 = {
    for name, device in data.tailscale_device.host :
    name => one([
      for address in device.addresses : address
      if can(regex("^\\d{1,3}(\\.\\d{1,3}){3}$", address))
    ])
  }
}

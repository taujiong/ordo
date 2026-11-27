terraform {
  required_version = "= 1.13.9"

  # The skip_* flags and use_path_style are required by the S3-compatible endpoint.
  backend "s3" {
    bucket = "ordo"
    key    = "opentofu/foundation/terraform.tfstate"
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
    spaceship = {
      source  = "namecheap/spaceship"
      version = "= 1.0.7"
    }
    tailscale = {
      source  = "tailscale/tailscale"
      version = "= 0.30.0"
    }
  }
}

locals {
  manifest = jsondecode(file("${path.module}/../../config/manifest.json"))
  domain   = local.manifest.static.network.domain
}

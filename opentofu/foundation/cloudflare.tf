provider "cloudflare" {}

data "cloudflare_zone" "main" {
  filter = {
    name = local.domain
  }
}

provider "spaceship" {}

resource "spaceship_domain" "main" {
  domain = local.domain

  nameservers = {
    provider = "custom"
    hosts    = toset(data.cloudflare_zone.main.name_servers)
  }
}

provider "spaceship" {}

resource "spaceship_domain" "main" {
  domain = var.domain

  nameservers = {
    provider = "custom"
    hosts    = toset(data.cloudflare_zone.main.name_servers)
  }
}

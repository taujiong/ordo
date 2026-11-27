provider "cloudflare" {}

data "cloudflare_zone" "main" {
  filter = {
    name = local.domain
  }
}

resource "cloudflare_dns_record" "host" {
  for_each = local.hosts

  zone_id = data.cloudflare_zone.main.zone_id
  name    = "${each.key}.host.${local.domain}"
  type    = "A"
  content = local.host_ipv4[each.key]
  ttl     = 1
  proxied = false
}

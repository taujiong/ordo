provider "tailscale" {}

data "tailscale_device" "host" {
  for_each = local.hosts
  hostname = each.key
  wait_for = "120s"
}

resource "tailscale_device_key" "host" {
  for_each            = local.hosts
  device_id           = data.tailscale_device.host[each.key].node_id
  key_expiry_disabled = true
}

resource "tailscale_device_subnet_routes" "exit_node" {
  for_each  = local.hosts
  device_id = data.tailscale_device.host[each.key].node_id
  routes    = ["0.0.0.0/0", "::/0"]
}

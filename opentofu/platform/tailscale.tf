provider "tailscale" {}

# The manifest decides which hosts advertise an exit node via
# nixSystemConfigurations.tailscale.advertiseExitNode. The provider only sets enabled
# routes, so a device that does not advertise them gets no route resource; removing a
# host from this map disables its exit-node routes on the next apply.
locals {
  exit_nodes = {
    for name, host in local.hosts :
    name => host
    if host.nixSystemConfigurations.tailscale.advertiseExitNode
  }
}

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
  for_each  = local.exit_nodes
  device_id = data.tailscale_device.host[each.key].node_id
  routes    = ["0.0.0.0/0", "::/0"]
}

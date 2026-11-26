{
  lib,
  host,
  config,
  ...
}:
{
  config = lib.mkIf config.services.tailscale.enable {
    services = {
      tailscale = {
        openFirewall = true;
        useRoutingFeatures = "both";
        extraUpFlags = [
          "--advertise-exit-node"
          "--hostname=${host.name}"
        ];
        authKeyFile = config.sops.secrets.tailscale_auth_key.path;
      };
    };

    sops.secrets = {
      tailscale_auth_key = {
        key = "tailscale_auth_key";
      };
    };
  };
}

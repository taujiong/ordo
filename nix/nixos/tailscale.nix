{
  lib,
  host,
  config,
  ...
}:
{
  options.custom.tailscale = {
    enable = lib.mkEnableOption "the ordo-managed Tailscale service";

    advertiseExitNode = lib.mkOption {
      type = lib.types.bool;
      description = "Advertise this host as a Tailscale exit node.";
    };
  };

  config = lib.mkIf config.custom.tailscale.enable {
    services = {
      tailscale = {
        enable = true;
        openFirewall = true;
        useRoutingFeatures = "both";
        # Always pass the flag: `tailscale up` rejects an omitted non-default setting.
        extraUpFlags = [
          "--advertise-exit-node=${lib.boolToString config.custom.tailscale.advertiseExitNode}"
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

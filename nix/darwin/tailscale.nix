{
  lib,
  host,
  config,
  ...
}:
let
  authKeyFile = config.sops.secrets.tailscale_auth_key.path;
in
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
      };
    };

    environment.systemPackages = [
      config.services.tailscale.package
    ];

    launchd.daemons.tailscaled-autoconnect = {
      # sops-install-secrets is a separate launchd job and may still be decrypting.
      # `tailscale up` rejects an omitted non-default setting; pass the flag explicitly.
      script = ''
        waited=0
        while [ ! -r ${authKeyFile} ] && [ "$waited" -lt 60 ]; do
          waited=$((waited + 1))
          sleep 1
        done
        if [ ! -r ${authKeyFile} ]; then
          echo "tailscaled-autoconnect: ${authKeyFile} is not readable" >&2
          exit 1
        fi
        exec ${lib.getExe config.services.tailscale.package} up --auth-key="file:${authKeyFile}" --hostname=${host.name} --advertise-exit-node=${lib.boolToString config.custom.tailscale.advertiseExitNode}
      '';
      serviceConfig = {
        RunAtLoad = true;
        KeepAlive.SuccessfulExit = false;
        ThrottleInterval = 30;
        StandardOutPath = "/var/log/tailscaled-autoconnect.log";
        StandardErrorPath = "/var/log/tailscaled-autoconnect.log";
      };
    };

    sops.secrets = {
      tailscale_auth_key = {
        key = "tailscale_auth_key";
      };
    };
  };
}

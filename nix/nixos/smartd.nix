{
  lib,
  host,
  user,
  config,
  manifest,
  ...
}:
{
  options.custom.smartd = {
    enable = lib.mkEnableOption "the ordo-managed smartd service and its mail notifications";
  };

  config = lib.mkIf config.custom.smartd.enable {
    services = {
      smartd = {
        enable = true;
        notifications.mail = {
          enable = config.custom.msmtp.enable;
          sender = "${host.name}.host@${manifest.static.network.domain}";
          recipient = user.email;
        };
        # -n standby,q avoids waking idle HDDs on each poll; ignored for NVMe.
        defaults.autodetected = "-a -n standby,q";
      };
    };
  };
}

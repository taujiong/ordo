{
  lib,
  host,
  manifest,
  ...
}:
{
  services = {
    smartd = {
      enable = lib.mkDefault true;
      notifications.mail = {
        enable = true;
        sender = "${host.name}.host@${manifest.static.network.domain}";
        recipient = manifest.users.${host.primaryUser}.email;
      };
      # -n standby,q avoids waking idle HDDs on each poll; ignored for NVMe.
      defaults.autodetected = "-a -n standby,q";
    };
  };
}

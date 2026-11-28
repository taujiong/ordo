{
  lib,
  host,
  user,
  config,
  manifest,
  ...
}:
{
  config = lib.mkIf config.boot.swraid.enable {
    boot.swraid.mdadmConf = ''
      MAILADDR ${user.email}
      MAILFROM ${host.name}.host@${manifest.static.network.domain}
    '';

    # The upstream mdmonitor.service ships without an [Install] section.
    systemd.targets.multi-user.wants = [ "mdmonitor.service" ];
  };
}

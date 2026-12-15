{
  lib,
  host,
  config,
  ...
}:
{
  # `boot.swraid.enable` is install-time state from disko or hardware.nix, not a custom switch.
  config = lib.mkIf config.boot.swraid.enable {
    boot.swraid.mdadmConf = ''
      MAILADDR ${host.user.email}
      MAILFROM ${host.mailFrom}
    '';

    # The upstream mdmonitor.service ships without an [Install] section.
    systemd.targets.multi-user.wants = [ "mdmonitor.service" ];
  };
}

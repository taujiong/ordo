{
  lib,
  config,
  ...
}:
{
  options.custom.openssh = {
    enable = lib.mkEnableOption "the ordo-managed OpenSSH server";
  };

  config = lib.mkIf config.custom.openssh.enable {
    services = {
      openssh = {
        enable = true;
        extraConfig = ''
          AllowGroups admin
          KbdInteractiveAuthentication no
          PasswordAuthentication no
          PermitRootLogin no
        '';
      };
    };
  };
}

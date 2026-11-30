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
        settings = {
          AllowGroups = [ "wheel" ];
          KbdInteractiveAuthentication = false;
          PasswordAuthentication = false;
          PermitRootLogin = "no";
        };
      };
    };
  };
}

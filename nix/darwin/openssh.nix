{ lib, ... }:
{
  services = {
    openssh = {
      enable = lib.mkDefault true;
      extraConfig = ''
        AllowGroups admin
        KbdInteractiveAuthentication no
        PasswordAuthentication no
        PermitRootLogin no
      '';
    };
  };
}

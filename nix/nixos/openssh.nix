{ lib, ... }:
{
  services = {
    openssh = {
      enable = lib.mkDefault true;
      settings = {
        AllowGroups = [ "wheel" ];
        KbdInteractiveAuthentication = false;
        PasswordAuthentication = false;
        PermitRootLogin = "no";
      };
    };
  };
}

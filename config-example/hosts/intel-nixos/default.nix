{ lib, ... }:
{
  imports = [
    ./hardware.nix
    (lib.modules.importJSON ./host.json)
  ];

  system.stateVersion = "26.11";
}

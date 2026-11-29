{ lib, ... }:
{
  imports = [
    (lib.modules.importJSON ./host.json)
  ];

  system.stateVersion = 7;
}

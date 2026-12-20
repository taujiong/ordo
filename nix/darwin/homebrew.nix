{
  lib,
  pkgs,
  config,
  ...
}:
{
  config = lib.mkIf (pkgs.stdenv.hostPlatform.system != "x86_64-darwin") {
    homebrew = {
      enable = true;
      global = {
        autoUpdate = false;
      };
    };

    environment.systemPath = [
      "${config.homebrew.prefix}/bin"
    ];
  };
}

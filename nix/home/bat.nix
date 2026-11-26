{ lib, config, ... }:
{
  programs = {
    bat = {
      enable = true;
      config = {
        italic-text = "always";
        style = "full";
      };
    };
  };

  home.shellAliases = {
    cat = "${lib.getExe config.programs.bat.package} -p";
  };
}

{ lib, config, ... }:
{
  programs = {
    yazi = {
      enable = true;
      settings = {
        mgr = {
          linemode = "mtime";
          show_hidden = true;
        };
        preview = {
          wrap = "yes";
        };
      };
    };
  };

  home.shellAliases = {
    ee = "${lib.getExe config.programs.yazi.package}";
  };
}

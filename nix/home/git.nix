{
  lib,
  host,
  config,
  ...
}:
{
  programs = {
    git = {
      enable = true;
      lfs.enable = true;

      settings = {
        core = {
          quotePath = false;
        };
        init = {
          defaultBranch = "main";
        };
        log = {
          date = "format-local:%Y-%m-%d %H:%M:%S";
        };
        user = {
          inherit (host.user) email name;
        };
      };
    };

    difftastic = {
      enable = true;
      # Home Manager 26.11 replaced the 26.05 git booleans with a mode enum.
      git =
        if lib.versionAtLeast config.home.version.release "26.11" then
          {
            enable = true;
            mode = "both";
          }
        else
          {
            enable = true;
            diffToolMode = true;
          };
    };

    gh = {
      enable = true;
      settings = {
        git_protocol = "ssh";
      };
    };

    lazygit = {
      enable = true;
      settings = {
        gui = {
          expandFocusedSidePanel = true;
          showRandomTip = false;
          nerdFontsVersion = "3";
        };
        git = {
          diffRenderers = [
            {
              type = "extDiff";
            }
          ];
        };
      };
    };
  };

  # Allow programs to modify the .gitconfig file, e.g. git-ai wants to add trace2.eventTarget
  home.activation.touchGitConfig = config.lib.dag.entryAfter [ "writeBoundary" ] ''
    touch "$HOME/.gitconfig"
  '';
}

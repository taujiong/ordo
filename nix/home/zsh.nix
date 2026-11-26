{ lib, config, ... }:
{
  programs = {
    zsh = {
      enable = true;
      dotDir = "${config.xdg.configHome}/zsh";
      enableCompletion = true;
      autosuggestion.enable = true;
      syntaxHighlighting.enable = true;

      history = {
        share = true;
        ignoreAllDups = true;
      };

      initContent = lib.mkMerge [
        ''
          # case-insensitive completion matching
          zstyle ':completion:*' matcher-list 'm:{a-zA-Z}={A-Za-z}'
          # reuse LS_COLORS for completion listing colors
          zstyle ':completion:*' list-colors "''${(s.:.)LS_COLORS}"
        ''
        # Leave ~/.zshrc outside Nix so it can be edited without a rebuild.
        (lib.mkOrder 1500 ''
          if [ -f "$HOME/.zshrc" ]; then
            source "$HOME/.zshrc"
          fi
        '')
      ];
    };
  };

  home.shell.enableZshIntegration = true;
}

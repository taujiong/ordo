{
  lib,
  pkgs,
  config,
  ...
}:
{
  programs = {
    neovim = {
      enable = true;
      defaultEditor = true;
      # Keep ~/.config/nvim/init.lua under manual management.
      sideloadInitLua = true;
    };
  };

  # CLI tools required by the editor, e.g. ripgrep for live grep, tree-sitter for parsers.
  home.packages = with pkgs; [
    ripgrep
    tree-sitter
  ];

  home.shellAliases = {
    vv = "${lib.getExe config.programs.neovim.finalPackage}";
  };
}

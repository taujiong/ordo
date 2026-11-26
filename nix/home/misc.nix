{ pkgs, ... }:
{
  xdg.enable = true;

  home.packages = with pkgs; [
    lsof
    nixd
    jq
  ];
}

{ pkgs, ... }:
pkgs.mkShell {
  packages = with pkgs; [
    lefthook
    nixfmt
    oxfmt
    treefmt
  ];
}

{ pkgs, ... }:
pkgs.mkShell {
  packages = with pkgs; [
    lefthook
    nixfmt
    nodejs-slim_26
    opentofu
    oxfmt
    pnpm
    treefmt
  ];
}

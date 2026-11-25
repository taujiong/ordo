{ pkgs, ... }:
pkgs.mkShell {
  packages = with pkgs; [
    lefthook
    nixfmt
    nodejs-slim_26
    oxfmt
    pnpm
    treefmt
  ];
}

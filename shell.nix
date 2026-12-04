{ pkgs, ... }:
pkgs.mkShell {
  packages = with pkgs; [
    deploy-rs
    lefthook
    nixfmt
    nodejs-slim_latest
    opentofu
    oxfmt
    pnpm
    sops
    treefmt
  ];
}

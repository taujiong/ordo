{ pkgs, ... }:
let
  packages = import ./nix/packages { inherit pkgs; };
in
pkgs.mkShell {
  packages = with pkgs; [
    deploy-rs
    lefthook
    nixfmt
    packages.official-nodejs-lts
    opentofu
    oxfmt
    pnpm
    sops
    treefmt
  ];
}

{ pkgs, config, ... }:
let
  # Volta stores shims and downloaded toolchains under VOLTA_HOME; keep it in
  # the home directory because the Nix store is read-only.
  voltaHome = "${config.home.homeDirectory}/.volta";
in
{
  home = {
    packages = [ pkgs.volta ];
    sessionVariables.VOLTA_HOME = voltaHome;
    sessionPath = [ "${voltaHome}/bin" ];
  };
}

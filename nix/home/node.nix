{ pkgs, config, ... }:
let
  # Keep the user-level npm prefix at ~/.local; nixpkgs npm otherwise defaults
  # to the read-only store, where `npm install -g` fails.
  prefix = "${config.home.homeDirectory}/.local";
in
{
  home = {
    packages = [ pkgs.nodejs_latest ];
    sessionVariables.NPM_CONFIG_PREFIX = prefix;
    sessionPath = [ "${prefix}/bin" ];
  };
}

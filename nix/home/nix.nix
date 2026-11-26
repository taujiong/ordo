{ config, ... }:
{
  sops = {
    secrets = {
      nix_github_token = {
        key = "github_authentication_only_token";
      };
    };

    templates = {
      nix_conf = {
        content = ''
          access-tokens = github.com=${config.sops.placeholder.nix_github_token}
        '';
        path = "${config.xdg.configHome}/nix/nix.conf";
      };
    };
  };
}

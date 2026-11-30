{
  lib,
  config,
  ...
}:
{
  options.custom.nix = {
    injectAccessTokens = lib.mkOption {
      type = lib.types.bool;
      description = "Inject the GitHub token into nix.conf as an access token.";
    };
  };

  config.sops = lib.mkIf config.custom.nix.injectAccessTokens {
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

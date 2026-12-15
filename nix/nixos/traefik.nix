{
  lib,
  host,
  config,
  manifest,
  ...
}:
let
  port = 443;
in
{
  options.custom.traefik = {
    enable = lib.mkEnableOption "the ordo-managed Traefik service";
  };

  config = lib.mkIf config.custom.traefik.enable {
    services = {
      traefik = {
        enable = true;
        environmentFiles = [ config.sops.templates."traefik_env".path ];
        staticConfigOptions = {
          entrypoints.https = {
            address = ":${toString port}";
            http.tls.certresolver = "cloudflare";
          };
          api.dashboard = true;
          certificatesresolvers.cloudflare.acme = {
            email = host.user.email;
            dnschallenge.provider = "cloudflare";
          };
        };
        # The module system merges this with the generated and service-owned routers.
        dynamicConfigOptions.http.routers.traefik = {
          rule = "Host(`traefik.${manifest.static.network.domain}`)";
          service = "api@internal";
          entrypoints = [ "https" ];
        };
      };
    };

    networking.firewall.allowedTCPPorts = [ port ];

    sops = {
      secrets = {
        traefik_cloudflare_api_token = {
          key = "cloudflare_api_token";
        };
      };

      templates = {
        traefik_env.content = ''
          CLOUDFLARE_DNS_API_TOKEN=${config.sops.placeholder.traefik_cloudflare_api_token}
          CLOUDFLARE_POLLING_INTERVAL=10
          CLOUDFLARE_PROPAGATION_TIMEOUT=300
        '';
      };
    };
  };
}

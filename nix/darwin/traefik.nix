{
  lib,
  host,
  pkgs,
  config,
  ...
}:
let
  format = pkgs.formats.toml { };
  dataDir = "/var/lib/traefik";
  port = 443;
  tokenFile = config.sops.secrets.traefik_cloudflare_api_token.path;

  staticConfigFile = format.generate "traefik.toml" {
    entryPoints.https = {
      address = ":${toString port}";
      http.tls.certresolver = "cloudflare";
    };
    certificatesResolvers.cloudflare.acme = {
      email = host.user.email;
      storage = "${dataDir}/acme.json";
      dnschallenge.provider = "cloudflare";
    };
    providers.file.filename = "/etc/traefik/dynamic.toml";
  };

  dynamicConfigFile = format.generate "traefik-dynamic.toml" config.services.traefik.dynamicConfigOptions;
in
{
  options = {
    custom.traefik = {
      enable = lib.mkEnableOption "the ordo-managed Traefik service";
    };

    services.traefik.dynamicConfigOptions = lib.mkOption {
      description = "Dynamic configuration for Traefik.";
      type = format.type;
      default = { };
      example = {
        http.routers.router1 = {
          rule = "Host(`localhost`)";
          service = "service1";
        };
      };
    };
  };

  config = lib.mkIf config.custom.traefik.enable {
    environment.etc = {
      "traefik/traefik.toml".source = staticConfigFile;
      "traefik/dynamic.toml".source = dynamicConfigFile;
    };

    system.activationScripts.preActivation.text = lib.mkAfter ''
      install -d -m 0700 ${dataDir}
    '';

    launchd.daemons.traefik = {
      # Unused by Traefik: bump the plist on config change; watcher cannot follow store symlinks.
      environment = {
        TRAEFIK_STATIC_CONFIG = "${staticConfigFile}";
        TRAEFIK_DYNAMIC_CONFIG = "${dynamicConfigFile}";
      };

      script = ''
        # sops-install-secrets is a separate launchd job and may still be decrypting.
        waited=0
        while [ ! -r ${tokenFile} ] && [ "$waited" -lt 60 ]; do
          waited=$((waited + 1))
          sleep 1
        done
        if [ ! -r ${tokenFile} ]; then
          echo "traefik: ${tokenFile} is not readable" >&2
          exit 1
        fi
        export CLOUDFLARE_DNS_API_TOKEN="$(cat ${tokenFile})"
        export CLOUDFLARE_POLLING_INTERVAL=10
        export CLOUDFLARE_PROPAGATION_TIMEOUT=300
        exec ${lib.getExe pkgs.traefik} --configfile=/etc/traefik/traefik.toml
      '';
      serviceConfig = {
        RunAtLoad = true;
        KeepAlive.SuccessfulExit = false;
        ThrottleInterval = 30;
        WorkingDirectory = dataDir;
        StandardOutPath = "/var/log/traefik.log";
        StandardErrorPath = "/var/log/traefik.log";
      };
    };

    sops.secrets = {
      traefik_cloudflare_api_token = {
        key = "cloudflare_api_token";
      };
    };
  };
}

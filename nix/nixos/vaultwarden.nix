{
  lib,
  config,
  manifest,
  ...
}:
let
  dataDir = "/var/lib/vaultwarden";
  domain = "vaultwarden.${manifest.static.network.domain}";
  port = 8000;
in
{
  options.custom.vaultwarden = {
    enable = lib.mkEnableOption "the ordo-managed Vaultwarden service";
  };

  config = lib.mkIf config.custom.vaultwarden.enable {
    services = {
      vaultwarden = {
        enable = true;
        inherit domain;
        dbBackend = "postgresql";
        configurePostgres = true;
        config = {
          ADMIN_TOKEN_FILE = config.sops.secrets.vaultwarden_admin_token.path;
          INVITATIONS_ALLOWED = false;
          ROCKET_ADDRESS = "127.0.0.1";
          ROCKET_PORT = port;
          SIGNUPS_ALLOWED = false;
          SMTP_HOST = manifest.static.smtp.host;
          SMTP_PORT = manifest.static.smtp.starttlsPort;
          SMTP_SECURITY = "starttls";
          SMTP_USERNAME = manifest.static.smtp.user;
          SMTP_PASSWORD_FILE = config.sops.secrets.vaultwarden_smtp_password.path;
          SMTP_FROM = "vaultwarden.service@${manifest.static.network.domain}";
        };
      };

      traefik = {
        dynamicConfigOptions.http = {
          routers.vaultwarden = {
            rule = "Host(`${domain}`)";
            service = "vaultwarden";
            entrypoints = [ "https" ];
          };
          services.vaultwarden.loadbalancer.servers = [
            { url = "http://127.0.0.1:${toString port}"; }
          ];
        };
      };
    };

    sops.secrets = {
      vaultwarden_admin_token = {
        key = "vaultwarden_admin_token";
        owner = "vaultwarden";
      };
      vaultwarden_smtp_password = {
        key = "smtp_password";
        owner = "vaultwarden";
      };
    };

    internal.restic = {
      paths = [ dataDir ];
      # Regenerated on demand (icon_cache) or holds incomplete uploads (tmp).
      exclude = [
        "${dataDir}/icon_cache"
        "${dataDir}/tmp"
      ];
      units = [ "vaultwarden.service" ];
    };
  };
}

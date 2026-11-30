{
  lib,
  pkgs,
  config,
  ...
}:
let
  dumpDir = "/var/backup/postgresql";
in
{
  options.custom.postgresql = {
    enable = lib.mkEnableOption "the ordo-managed PostgreSQL service";
  };

  config = lib.mkIf config.custom.postgresql.enable {
    services = {
      postgresql = {
        enable = true;
        # Socket-only: an empty `listen_addresses` disables all IP interfaces.
        settings.listen_addresses = lib.mkForce "";
      };
    };

    internal.restic = {
      paths = [ dumpDir ];
      # The server is socket-only with peer auth, so the dump must run as the postgres OS user.
      prepareCommand = ''
        umask 0077
        mkdir -p ${dumpDir}
        ${lib.getExe' pkgs.util-linux "runuser"} -u ${config.services.postgresql.superUser} -- ${config.services.postgresql.package}/bin/pg_dumpall > ${dumpDir}/all.sql
      '';
      units = [ "postgresql.service" ];
    };
  };
}

{
  lib,
  pkgs,
  config,
  ...
}:
let
  prepareCommand = lib.trim config.custom.restic.prepareCommand;
  repository = config.custom.restic.repository;
in
{
  options.custom.restic = {
    enable = lib.mkEnableOption "the ordo-managed restic backup";

    repository = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "Local restic repository directory. Must be non-empty when enable is true.";
    };

    paths = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "Paths included in the backup.";
    };

    exclude = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "Patterns excluded from the backup.";
    };

    prepareCommand = lib.mkOption {
      type = lib.types.lines;
      default = "";
      description = "Script run before the backup to write service data into `paths`.";
    };

    units = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "Systemd units the backup must start after.";
    };

    requiresMountsFor = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "Mount points the backup depends on, passed to systemd's RequiresMountsFor.";
    };
  };

  config = lib.mkMerge [
    {
      assertions = [
        {
          assertion = !config.custom.restic.enable || (repository != null && repository != "");
          message = "custom.restic.enable requires a non-empty custom.restic.repository";
        }
      ];
    }

    (lib.mkIf (config.custom.restic.enable && repository != null && repository != "") {
      services.restic.backups.local = {
        repository = repository;
        passwordFile = config.sops.secrets.restic_password.path;
        paths = config.custom.restic.paths;
        exclude = config.custom.restic.exclude;
        initialize = true;
        runCheck = true;
        checkOpts = [ "--read-data-subset=10%" ];
        extraBackupArgs = [ "--cleanup-cache" ];
        pruneOpts = [
          "--keep-daily 7"
          "--keep-weekly 4"
          "--keep-monthly 12"
        ];
        timerConfig = {
          OnCalendar = "03:00";
          RandomizedDelaySec = "20m";
          Persistent = true;
        };
      }
      // lib.optionalAttrs (prepareCommand != "") {
        # The NixOS module wraps this in `pkgs.writeScript`, which adds no shebang or `set -e`.
        backupPrepareCommand = "#!${pkgs.runtimeShell}\nset -euo pipefail\n${prepareCommand}";
      };

      systemd.services.restic-backups-local = {
        requires = config.custom.restic.units;
        after = config.custom.restic.units;
        unitConfig.RequiresMountsFor = config.custom.restic.requiresMountsFor;
      };

      sops.secrets = {
        restic_password = {
          key = "restic_password";
        };
      };
    })
  ];
}

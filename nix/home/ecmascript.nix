{
  lib,
  config,
  pkgs,
  ...
}:
let
  packages = import ../packages { inherit pkgs; };
  globalPackages = config.custom.ecmascript.globalPackages;
  pnpmHome = "${config.home.homeDirectory}/.local/share/pnpm";
  pnpmBinDir = "${pnpmHome}/bin";
in
{
  options.custom.ecmascript = {
    globalPackages = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "Packages installed globally with pnpm at the end of home-manager activation.";
    };
  };

  config.home = {
    packages = [
      packages.official-nodejs-lts
      pkgs.pnpm
    ];
    sessionVariables = {
      PNPM_HOME = pnpmHome;
    };
    sessionPath = [ pnpmBinDir ];
    activation = lib.mkIf (globalPackages != [ ]) {
      installPnpmGlobalPackages = config.lib.dag.entryAfter [ "writeBoundary" ] ''
        PNPM_HOME=${lib.escapeShellArg pnpmHome} PATH=${lib.escapeShellArg pnpmBinDir}:"$PATH" run ${lib.getExe pkgs.pnpm} add -g --prefer-offline ${lib.escapeShellArgs globalPackages}
      '';
    };
  };
}

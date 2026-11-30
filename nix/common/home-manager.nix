{
  lib,
  host,
  user,
  manifest,
  configRoot,
  ...
}:
{
  home-manager = {
    useGlobalPkgs = true;
    useUserPackages = true;
    backupFileExtension = "hmbak";

    users.${user.name} = {
      imports = [
        {
          _module.args = {
            inherit
              host
              user
              manifest
              configRoot
              ;
          };
        }
        # The manifest owns the home custom options; the home file owns native settings.
        # Keep the wiring in sync with apps/cli/src/utils/nix-schema.nix.
        { custom = user.nixHomeConfigurations; }
        "${configRoot}/homes/${user.person}@${host.name}.nix"
      ]
      ++ (lib.custom.module.collectNixModules "home");
    };
  };
}

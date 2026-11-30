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
        # The home Nix file owns native settings and home custom options.
        "${configRoot}/homes/${user.person}@${host.name}.nix"
      ]
      ++ (lib.custom.module.collectNixModules "home");
    };
  };
}

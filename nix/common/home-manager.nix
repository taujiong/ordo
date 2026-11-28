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
        (lib.modules.importJSON "${configRoot}/homes/${user.person}@${host.name}.json")
      ]
      ++ (lib.custom.module.collectNixModules "home");
    };
  };
}

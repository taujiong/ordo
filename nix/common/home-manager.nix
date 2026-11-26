{
  lib,
  host,
  manifest,
  configRoot,
  ...
}:
{
  home-manager = {
    useGlobalPkgs = true;
    useUserPackages = true;
    backupFileExtension = "hmbak";

    users.${host.primaryUser} =
      let
        userData = manifest.users.${host.primaryUser};
      in
      {
        imports = [
          {
            _module.args = {
              inherit host manifest configRoot;
              user = userData // {
                name = host.primaryUser;
              };
            };
          }
          (lib.modules.importJSON "${configRoot}/homes/${host.primaryUser}@${host.name}.json")
        ]
        ++ (lib.custom.module.collectNixModules "home");
      };
  };
}

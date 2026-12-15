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
    extraSpecialArgs = {
      inherit host manifest configRoot;
    };

    users.${host.user.name} = {
      imports = [
        "${configRoot}/homes/${host.user.person}@${host.name}.nix"
        (lib.modules.importJSON "${configRoot}/homes/${host.user.person}@${host.name}.json")
      ]
      ++ (lib.custom.module.collectNixModules "home");
    };
  };
}

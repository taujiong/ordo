{
  lib,
  host,
  manifest,
  configRoot,
  ...
}:
let
  customLib = import ../lib.nix { inherit lib; };
in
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
      ++ (customLib.module.collectNixModules "home");
    };
  };
}

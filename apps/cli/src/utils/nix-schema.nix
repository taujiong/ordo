# Introspection input for nix-schema.test.ts. The standalone home-manager evaluation
# mirrors flake.nix and nix/common/home-manager.nix because the embedded users.<name>
# value exposes no `options` attribute. ORDO_REPO_ROOT comes from the test; `--impure`
# enables getEnv and keeps Nix on git+file:// instead of copying config/ into the store.
let
  repoRoot = builtins.getEnv "ORDO_REPO_ROOT";
  flake = builtins.getFlake "git+file://${repoRoot}";
  inherit (flake.inputs) nixpkgs home-manager sops-nix;
  lib = nixpkgs.lib;
  configRoot = flake.inputs.configRoot;
  manifest = lib.importJSON (configRoot + "/manifest.json");

  resolveUser =
    hostName:
    let
      spec = manifest.hosts.${hostName}.user;
      person = manifest.users.${spec.person};
    in
    person
    // {
      inherit (spec) person nixHomeConfigurations;
      name = spec.name or spec.person;
      email = spec.email or person.email;
    };

  hostFor =
    hostName:
    let
      hostData = manifest.hosts.${hostName};
    in
    removeAttrs hostData [ "user" ]
    // {
      name = hostName;
    };

  walk =
    custom:
    let
      go =
        path: node:
        if builtins.isAttrs node && (node._type or null) == "option" then
          {
            ${path} = {
              type = node.type.name;
              typeDescription = node.type.description or "";
              elementType = node.type.nestedTypes.elemType.name or null;
            };
          }
        else if builtins.isAttrs node then
          builtins.foldl' (
            acc: name: acc // go (if path == "" then name else "${path}.${name}") node.${name}
          ) { } (builtins.attrNames node)
        else
          {
            ${path} = {
              type = "unexpected";
              typeDescription = builtins.typeOf node;
              elementType = null;
            };
          };
    in
    go "" custom;

  homeFor =
    hostName:
    let
      hostData = manifest.hosts.${hostName};
      user = resolveUser hostName;
      host = hostFor hostName;
      homeModules = map (modulePath: import modulePath) (
        builtins.filter (modulePath: lib.strings.hasSuffix ".nix" modulePath) (
          lib.filesystem.listFilesRecursive (flake.outPath + "/nix/home")
        )
      );
    in
    home-manager.lib.homeManagerConfiguration {
      pkgs = nixpkgs.legacyPackages.${hostData.system};
      extraSpecialArgs = {
        inherit
          host
          user
          manifest
          configRoot
          ;
      };
      modules = [
        sops-nix.homeManagerModules.sops
        {
          home.username = user.name;
          home.homeDirectory =
            if hostData.system == "aarch64-darwin" then "/Users/${user.name}" else "/home/${user.name}";
        }
        { custom = user.nixHomeConfigurations; }
        (configRoot + "/homes/${user.person}@${hostName}.nix")
      ]
      ++ homeModules;
    };
in
{
  options = {
    nixos = walk flake.nixosConfigurations.intel-nixos.options.custom;
    darwin = walk flake.darwinConfigurations.m1-mac.options.custom;
    home = walk (homeFor "intel-nixos").options.custom;
  };
  config = {
    nixos = flake.nixosConfigurations.intel-nixos.config.custom;
    darwin = flake.darwinConfigurations.m1-mac.config.custom;
    home = (homeFor "intel-nixos").config.custom;
  };
}

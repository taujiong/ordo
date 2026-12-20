{
  inputs = {
    # `ordo host deploy` prepares a temporary tree with the private config at ./config.
    configRoot.url = "path:./config";
    configRoot.flake = false;

    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

    # nixos-unstable no longer supports x86_64-darwin; hosts on it use these 26.05 inputs.
    nixpkgs-2605.url = "github:NixOS/nixpkgs/nixos-26.05";

    deploy-rs.url = "github:serokell/deploy-rs";
    deploy-rs.inputs.nixpkgs.follows = "nixpkgs";

    disko.url = "github:nix-community/disko";
    disko.inputs.nixpkgs.follows = "nixpkgs";

    home-manager.url = "github:nix-community/home-manager";
    home-manager.inputs.nixpkgs.follows = "nixpkgs";

    home-manager-2605.url = "github:nix-community/home-manager/release-26.05";
    home-manager-2605.inputs.nixpkgs.follows = "nixpkgs-2605";

    nix-darwin.url = "github:nix-darwin/nix-darwin";
    nix-darwin.inputs.nixpkgs.follows = "nixpkgs";

    nix-darwin-2605.url = "github:nix-darwin/nix-darwin/nix-darwin-26.05";
    nix-darwin-2605.inputs.nixpkgs.follows = "nixpkgs-2605";

    sops-nix.url = "github:Mic92/sops-nix";
    sops-nix.inputs.nixpkgs.follows = "nixpkgs";
  };
  outputs =
    {
      self,
      disko,
      nixpkgs,
      sops-nix,
      deploy-rs,
      configRoot,
      nix-darwin,
      home-manager,
      nixpkgs-2605,
      nix-darwin-2605,
      home-manager-2605,
      ...
    }:
    let
      customLib = import ./lib.nix { lib = nixpkgs.lib; };

      manifest = nixpkgs.lib.importJSON "${configRoot}/nix.json";

      sharedHomeManagerConfigurations = {
        home-manager.sharedModules = [
          sops-nix.homeManagerModules.sops
        ];
      };

      inputsForSystem =
        system:
        if customLib.system.usesRelease2605 system then
          {
            darwin = nix-darwin-2605;
            home = home-manager-2605;
            pkgs = nixpkgs-2605;
          }
        else
          {
            darwin = nix-darwin;
            home = home-manager;
            pkgs = nixpkgs;
          };

      systemConfigurations = self.nixosConfigurations // self.darwinConfigurations;
    in
    {
      packages = customLib.system.forEachSystem (
        system:
        let
          darwinInputs = inputsForSystem system;
        in
        nixpkgs.lib.optionalAttrs (darwinInputs.darwin.packages.${system} ? darwin-rebuild) {
          inherit (darwinInputs.darwin.packages.${system}) darwin-rebuild;
        }
      );

      darwinConfigurations = builtins.mapAttrs (
        hostName: hostData:
        let
          inputs = inputsForSystem hostData.system;
        in
        inputs.darwin.lib.darwinSystem {
          specialArgs = {
            inherit manifest configRoot;
            host = hostData;
          };
          modules = [
            inputs.home.darwinModules.home-manager
            sops-nix.darwinModules.sops
            sharedHomeManagerConfigurations
            "${configRoot}/hosts/${hostName}"
          ]
          ++ (customLib.module.collectNixModules "common")
          ++ (customLib.module.collectNixModules "darwin");
        }
      ) (nixpkgs.lib.filterAttrs (_: hostData: customLib.system.isDarwin hostData.system) manifest.hosts);

      nixosConfigurations = builtins.mapAttrs (
        hostName: hostData:
        nixpkgs.lib.nixosSystem {
          specialArgs = {
            inherit manifest configRoot;
            host = hostData;
          };
          modules = [
            disko.nixosModules.disko
            home-manager.nixosModules.home-manager
            sops-nix.nixosModules.sops
            sharedHomeManagerConfigurations
            "${configRoot}/hosts/${hostName}"
          ]
          ++ (customLib.module.collectNixModules "common")
          ++ (customLib.module.collectNixModules "nixos");
        }
      ) (nixpkgs.lib.filterAttrs (_: hostData: customLib.system.isLinux hostData.system) manifest.hosts);

      deploy.nodes = builtins.mapAttrs (
        hostName: hostConfigurations:
        let
          hostData = manifest.hosts.${hostName};
          isDarwin = hostConfigurations.pkgs.stdenv.hostPlatform.isDarwin;
          hostNixpkgs = (inputsForSystem hostData.system).pkgs;
          pkg = import hostNixpkgs {
            system = hostData.system;
            overlays = [
              deploy-rs.overlays.default
              # Reuse the cached nixpkgs binary and take only `lib` from the flake input.
              (final: prev: {
                deploy-rs = {
                  inherit (hostConfigurations.pkgs) deploy-rs;
                  lib = prev.deploy-rs.lib;
                };
              })
            ];
          };
        in
        {
          hostname = hostName;
          tempPath = if isDarwin then "/private/tmp" else "/tmp";
          profiles.system = {
            sshUser = hostData.user.name;
            user = "root";
            remoteBuild = true;
            magicRollback = true;
            path =
              if isDarwin then
                pkg.deploy-rs.lib.activate.darwin hostConfigurations
              else
                pkg.deploy-rs.lib.activate.nixos hostConfigurations;
          };
        }
      ) systemConfigurations;
    };
}

{
  inputs = {
    # `ordo host deploy` prepares a temporary tree with the private config at ./config.
    configRoot.url = "path:./config";
    configRoot.flake = false;

    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

    deploy-rs.url = "github:serokell/deploy-rs";
    deploy-rs.inputs.nixpkgs.follows = "nixpkgs";

    disko.url = "github:nix-community/disko";
    disko.inputs.nixpkgs.follows = "nixpkgs";

    home-manager.url = "github:nix-community/home-manager";
    home-manager.inputs.nixpkgs.follows = "nixpkgs";

    nix-darwin.url = "github:nix-darwin/nix-darwin";
    nix-darwin.inputs.nixpkgs.follows = "nixpkgs";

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
      ...
    }:
    let
      lib = nixpkgs.lib.extend (
        final: _prev: {
          custom = import ./lib.nix { lib = final; };
        }
      );

      manifest = lib.importJSON "${configRoot}/nix.json";

      sharedHomeManagerConfigurations = {
        home-manager.sharedModules = [
          sops-nix.homeManagerModules.sops
        ];
      };

      systemConfigurations = self.nixosConfigurations // self.darwinConfigurations;
    in
    {
      packages = lib.custom.system.forEachSystem (
        system:
        lib.optionalAttrs (nix-darwin.packages.${system} ? darwin-rebuild) {
          inherit (nix-darwin.packages.${system}) darwin-rebuild;
        }
      );

      darwinConfigurations = builtins.mapAttrs (
        hostName: hostData:
        nix-darwin.lib.darwinSystem {
          specialArgs = {
            inherit lib manifest configRoot;
            host = hostData;
          };
          modules = [
            home-manager.darwinModules.home-manager
            sops-nix.darwinModules.sops
            sharedHomeManagerConfigurations
            "${configRoot}/hosts/${hostName}"
          ]
          ++ (lib.custom.module.collectNixModules "common")
          ++ (lib.custom.module.collectNixModules "darwin");
        }
      ) (lib.filterAttrs (_: hostData: lib.custom.system.isDarwin hostData.system) manifest.hosts);

      nixosConfigurations = builtins.mapAttrs (
        hostName: hostData:
        nixpkgs.lib.nixosSystem {
          specialArgs = {
            inherit lib manifest configRoot;
            host = hostData;
          };
          modules = [
            disko.nixosModules.disko
            home-manager.nixosModules.home-manager
            sops-nix.nixosModules.sops
            sharedHomeManagerConfigurations
            "${configRoot}/hosts/${hostName}"
          ]
          ++ (lib.custom.module.collectNixModules "common")
          ++ (lib.custom.module.collectNixModules "nixos");
        }
      ) (lib.filterAttrs (_: hostData: lib.custom.system.isLinux hostData.system) manifest.hosts);

      deploy.nodes = builtins.mapAttrs (
        hostName: hostConfigurations:
        let
          hostData = manifest.hosts.${hostName};
          isDarwin = hostConfigurations.pkgs.stdenv.hostPlatform.isDarwin;
          pkg = import nixpkgs {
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

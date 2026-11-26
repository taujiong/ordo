{
  inputs = {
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
      configRoot,
      nixpkgs,
      deploy-rs,
      disko,
      home-manager,
      nix-darwin,
      sops-nix,
      ...
    }:
    let
      lib = nixpkgs.lib.extend (
        final: _prev: {
          custom = import ./nix/lib.nix { lib = final; };
        }
      );

      manifest = lib.importJSON "${configRoot}/manifest.json";

      forEachSystem = lib.custom.system.forEachSystem;

      sharedHomeManagerConfigurations = {
        home-manager.sharedModules = [
          sops-nix.homeManagerModules.sops
        ];
      };

      systemConfigurations = self.nixosConfigurations // self.darwinConfigurations;
    in
    {
      devShells = forEachSystem (system: {
        default = import ./shell.nix {
          pkgs = nixpkgs.legacyPackages.${system};
        };
      });

      packages = forEachSystem (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        import ./nix/packages { inherit pkgs; }
        // lib.optionalAttrs (nix-darwin.packages.${system} ? darwin-rebuild) {
          inherit (nix-darwin.packages.${system}) darwin-rebuild;
        }
      );

      darwinConfigurations = builtins.mapAttrs (
        hostName: hostData:
        nix-darwin.lib.darwinSystem {
          specialArgs = {
            inherit lib manifest configRoot;
            host = hostData // {
              name = hostName;
            };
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
      ) (lib.filterAttrs (_: hostAttrs: lib.custom.system.isDarwin hostAttrs.system) manifest.hosts);

      nixosConfigurations = builtins.mapAttrs (
        hostName: hostData:
        nixpkgs.lib.nixosSystem {
          specialArgs = {
            inherit lib manifest configRoot;
            host = hostData // {
              name = hostName;
            };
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
      ) (lib.filterAttrs (_: hostAttrs: lib.custom.system.isLinux hostAttrs.system) manifest.hosts);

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
            sshUser = hostData.primaryUser;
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

      checks = forEachSystem (
        system:
        let
          deployLib =
            (import nixpkgs {
              inherit system;
              overlays = [ deploy-rs.overlays.default ];
            }).deploy-rs.lib;
        in
        deployLib.deployChecks {
          # Activation paths are system-specific: restrict each system's check to its own nodes.
          nodes = lib.filterAttrs (
            hostName: _: systemConfigurations.${hostName}.pkgs.stdenv.hostPlatform.system == system
          ) self.deploy.nodes;
        }
      );
    };
}

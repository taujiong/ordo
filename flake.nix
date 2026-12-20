{
  # The deployment flake lives in nix/flake.nix; this flake only provides the dev shell.
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    # nixos-unstable no longer supports x86_64-darwin; keep the last release that does.
    nixpkgs-2605.url = "github:NixOS/nixpkgs/nixos-26.05";
  };

  outputs =
    { nixpkgs, nixpkgs-2605, ... }:
    let
      customLib = import ./nix/lib.nix { lib = nixpkgs.lib; };

      nixpkgsFor = system: if customLib.system.usesRelease2605 system then nixpkgs-2605 else nixpkgs;
    in
    {
      devShells = customLib.system.forEachSystem (system: {
        default = import ./shell.nix {
          pkgs = (nixpkgsFor system).legacyPackages.${system};
        };
      });
    };
}

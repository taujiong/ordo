{
  # The deployment flake lives in nix/flake.nix; this flake only provides the dev shell.
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { nixpkgs, ... }:
    let
      customLib = import ./nix/lib.nix { lib = nixpkgs.lib; };
    in
    {
      devShells = customLib.system.forEachSystem (system: {
        default = import ./shell.nix {
          pkgs = nixpkgs.legacyPackages.${system};
        };
      });
    };
}

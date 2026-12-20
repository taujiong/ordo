{ lib, ... }:
{
  module = {
    collectNixModules =
      path:
      builtins.filter (lib.strings.hasSuffix ".nix") (
        lib.filesystem.listFilesRecursive (lib.path.append ./. path)
      );
  };

  system = {
    forEachSystem = lib.genAttrs [
      "aarch64-darwin"
      "aarch64-linux"
      "x86_64-darwin"
      "x86_64-linux"
    ];
    isDarwin = lib.strings.hasSuffix "darwin";
    isLinux = lib.strings.hasSuffix "linux";
    # nixos-unstable no longer supports x86_64-darwin; use the 26.05 release inputs for it.
    usesRelease2605 = system: system == "x86_64-darwin";
  };
}

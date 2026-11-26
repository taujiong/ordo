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
      "x86_64-linux"
    ];
    isDarwin = lib.strings.hasSuffix "darwin";
    isLinux = lib.strings.hasSuffix "linux";
  };
}

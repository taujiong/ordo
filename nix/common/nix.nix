{ host, ... }:
{
  nix = {
    gc = {
      automatic = true;
      options = "--delete-older-than 30d --max-freed 2G";
    };
    optimise = {
      automatic = true;
    };
    settings = {
      experimental-features = [
        "nix-command"
        "flakes"
      ];
      extra-substituters = [
        "https://nix-community.cachix.org"
      ];
      extra-trusted-public-keys = [
        "nix-community.cachix.org-1:mB9FSh9qf2dCimDSUo8Zy7bkq5CX+/rkCWyvRCYg3Fs="
      ];
      allowed-users = [ host.primaryUser ];
      trusted-users = [ host.primaryUser ];
    };
  };
}

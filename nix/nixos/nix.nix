{ host, ... }:
{
  nix = {
    gc = {
      dates = "weekly";
      randomizedDelaySec = "15min";
    };
    optimise = {
      dates = [ "weekly" ];
    };
  };

  # Allow the managed user to rebuild without a password for local and remote deployment.
  security.sudo.extraRules = [
    {
      users = [ host.user.name ];
      commands = [
        # Allow local deployment via nixos-rebuild.
        {
          command = "/run/current-system/sw/bin/nixos-rebuild";
          options = [ "NOPASSWD" ];
        }
        # Allow remote deployment via deploy-rs.
        {
          command = "/nix/store/*-activatable-nixos-system-*/activate-rs";
          options = [ "NOPASSWD" ];
        }
        # Allow deploy-rs to clean up its magic rollback canary files.
        {
          command = "/run/current-system/sw/bin/rm ^/tmp/deploy-rs-canary-[0-9a-z]+$";
          options = [ "NOPASSWD" ];
        }
      ];
    }
  ];
}

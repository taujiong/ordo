{ host, ... }:
{
  nix = {
    gc = {
      interval = [
        {
          Weekday = 4;
          Hour = 11;
          Minute = 0;
        }
      ];
    };
    optimise = {
      interval = [
        {
          Weekday = 4;
          Hour = 12;
          Minute = 0;
        }
      ];
    };
  };

  # Allow the managed user to rebuild without a password for local and remote deployment.
  security.sudo.extraConfig = ''
    # Allow local deployment via darwin-rebuild.
    ${host.user.name} ALL=(ALL) NOPASSWD: /run/current-system/sw/bin/darwin-rebuild

    # Allow remote deployment via deploy-rs.
    ${host.user.name} ALL=(ALL) NOPASSWD: /nix/store/*-activatable-darwin-system-*/activate-rs

    # Allow deploy-rs to clean up its magic rollback canary files.
    ${host.user.name} ALL=(ALL) NOPASSWD: /bin/rm ^/private/tmp/deploy-rs-canary-[0-9a-z]+$
  '';
}

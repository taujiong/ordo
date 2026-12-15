{
  lib,
  host,
  pkgs,
  config,
  configRoot,
  ...
}:
let
  # Secrets belong to the person; the age key is a machine-local file named after the login
  # account, so the two names are intentional.
  sshKey = "${config.home.homeDirectory}/.ssh/id_${host.user.name}";
  ageKey = "${config.xdg.configHome}/sops/age/keys.txt";
in
{
  home.packages = with pkgs; [
    sops
  ];

  sops = {
    defaultSopsFile = "${configRoot}/secrets/users/${host.user.person}.yaml";
    age.sshKeyPaths = [ sshKey ];
  };

  home.activation = {
    # The sops CLI only reads age keys from disk, so derive the key from the ssh key on every activation.
    deriveAgeKey = config.lib.dag.entryAfter [ "writeBoundary" "sops-nix" ] ''
      if [ -f "${sshKey}" ]; then
        (
          umask 077
          run mkdir -p "$(dirname "${ageKey}")"
          run ${lib.getExe pkgs.ssh-to-age} -private-key -i "${sshKey}" -o "${ageKey}"
        )
      fi
    '';
  }
  // lib.optionalAttrs pkgs.stdenv.hostPlatform.isDarwin {
    # sops-nix reloads its launchd agent by path, but home-manager only installs agent plists in
    # `setupLaunchAgents`. Depend on that step and restart via launchd, since a bootout/bootstrap
    # pair races and aborts activation. Upstream: Mic92/sops-nix#910, Mic92/sops-nix#997.
    sops-nix = config.lib.dag.entryAfter [ "setupLaunchAgents" ] (
      lib.mkForce ''
        if /bin/launchctl print "gui/$(id -u)/org.nix-community.home.sops-nix" >/dev/null 2>&1; then
          /bin/launchctl kickstart -k "gui/$(id -u)/org.nix-community.home.sops-nix" || true
        else
          /bin/launchctl bootstrap "gui/$(id -u)" "${config.home.homeDirectory}/Library/LaunchAgents/org.nix-community.home.sops-nix.plist" || true
        fi
      ''
    );
  };
}

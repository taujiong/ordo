{
  host,
  manifest,
  ...
}:
{
  # ControlPath requires the directory to exist; home-manager does not create it automatically.
  home.file.".ssh/control/.keep".text = "";
  home.file.".ssh/id_${host.user.name}.pub".text = host.user.sshPublicKey;

  programs = {
    ssh = {
      enable = true;
      enableDefaultConfig = false;
      # Leave ~/.ssh/config.local outside Nix so it can be edited without a rebuild.
      includes = [ "~/.ssh/config.local" ];

      settings =
        builtins.mapAttrs (hostName: hostData: {
          HostName =
            # Local deploys must work when Tailscale is down; local SSH does not need the tailnet.
            if hostName == host.name then "127.0.0.1" else hostData.fqdn;
          User = hostData.user.name;
        }) manifest.hosts
        // {
          "*" = {
            # Ease the first ssh connection by trusting an unknown host key on first use
            StrictHostKeyChecking = "accept-new";
            IdentityFile = "~/.ssh/id_${host.user.name}";
            ServerAliveInterval = 60;
            ServerAliveCountMax = 3;
            ControlMaster = "auto";
            ControlPath = "~/.ssh/control/%r@%h:%p";
            ControlPersist = "10m";
          };
        };
    };
  };
}

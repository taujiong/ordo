{
  host,
  user,
  manifest,
  ...
}:
{
  # ControlPath requires the directory to exist; home-manager does not create it automatically.
  home.file.".ssh/control/.keep".text = "";
  home.file.".ssh/id_${user.name}.pub".text = user.sshPublicKey;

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
            if hostName == host.name then "127.0.0.1" else "${hostName}.host.${manifest.static.network.domain}";
          # The manifest stores an optional login account that falls back to the person.
          UserName = hostData.user.name or hostData.user.person;
        }) manifest.hosts
        // {
          "*" = {
            # Ease the first ssh connection by trusting an unknown host key on first use
            StrictHostKeyChecking = "accept-new";
            IdentityFile = "~/.ssh/id_${user.name}";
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

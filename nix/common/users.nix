{
  lib,
  pkgs,
  user,
  manifest,
  ...
}:
{
  # Use zsh as the default shell for the host's managed account.
  programs.zsh.enable = true;

  users.users.${user.name} = {
    home = if pkgs.stdenv.hostPlatform.isDarwin then "/Users/${user.name}" else "/home/${user.name}";
    shell = pkgs.zsh;
    openssh.authorizedKeys.keys = lib.unique (
      map (allowedUser: manifest.users.${allowedUser}.sshPublicKey) user.authorizedUsers
      ++ [ user.sshPublicKey ]
    );
  };
}

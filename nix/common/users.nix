{
  lib,
  host,
  pkgs,
  manifest,
  ...
}:
{
  # Use zsh as the default shell for the host's managed account.
  programs.zsh.enable = true;

  users.users.${host.primaryUser} =
    let
      userData = manifest.users.${host.primaryUser};
    in
    {
      home =
        if pkgs.stdenv.hostPlatform.isDarwin then
          "/Users/${host.primaryUser}"
        else
          "/home/${host.primaryUser}";
      shell = pkgs.zsh;
      openssh.authorizedKeys.keys = lib.unique (
        map (allowedUser: manifest.users.${allowedUser}.sshPublicKey) (
          userData.authorizedUsers ++ [ host.primaryUser ]
        )
      );
    };
}

{
  lib,
  host,
  pkgs,
  ...
}:
{
  # Use zsh as the default shell for the host's managed account.
  programs.zsh.enable = true;

  users.users.${host.user.name} = {
    home =
      if pkgs.stdenv.hostPlatform.isDarwin then "/Users/${host.user.name}" else "/home/${host.user.name}";
    shell = pkgs.zsh;
    openssh.authorizedKeys.keys = lib.unique host.user.authorizedSshKeys;
  };
}

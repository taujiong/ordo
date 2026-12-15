{ host, ... }:
{
  users.users.${host.user.name} = {
    description = "${host.user.name} <${host.user.email}>";
    isNormalUser = true;
    extraGroups = [ "wheel" ];
  };
}

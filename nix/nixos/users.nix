{ user, ... }:
{
  users.users.${user.name} = {
    description = "${user.name} <${user.email}>";
    isNormalUser = true;
    extraGroups = [ "wheel" ];
  };
}

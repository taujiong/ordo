{
  host,
  manifest,
  ...
}:
{
  users.users.${host.primaryUser} =
    let
      userData = manifest.users.${host.primaryUser};
    in
    {
      description = "${host.primaryUser} <${userData.email}>";
      isNormalUser = true;
      extraGroups = [ "wheel" ];
    };
}

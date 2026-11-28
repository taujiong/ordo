{
  host,
  user,
  config,
  configRoot,
  ...
}:
{
  sops = {
    defaultSopsFile = "${configRoot}/secrets/hosts/${host.name}.yaml";
    age.sshKeyPaths = [
      "${config.users.users.${user.name}.home}/.ssh/id_${user.name}"
    ];
  };
}

{
  host,
  config,
  configRoot,
  ...
}:
{
  sops = {
    defaultSopsFile = "${configRoot}/secrets/hosts/${host.name}.yaml";
    age.sshKeyPaths = [
      "${config.users.users.${host.user.name}.home}/.ssh/id_${host.user.name}"
    ];
  };
}

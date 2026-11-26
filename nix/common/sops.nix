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
      "${config.users.users.${host.primaryUser}.home}/.ssh/id_${host.primaryUser}"
    ];
  };
}

{ host, ... }:
{
  networking.computerName = host.name;
}

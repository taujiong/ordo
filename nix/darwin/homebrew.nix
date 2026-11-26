{ config, ... }:
{
  homebrew = {
    enable = true;

    global = {
      autoUpdate = false;
    };
  };

  environment.systemPath = [
    "${config.homebrew.prefix}/bin"
  ];
}

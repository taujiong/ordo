{
  lib,
  pkgs,
  config,
  ...
}:
let
  fdCommand = "${lib.getExe config.programs.fd.package} --strip-cwd-prefix --hidden --follow --exclude .git";
  fileCommand = fdCommand + " --type f";
  dirCommand = fdCommand + " --type d";
  fileOptions = [
    "--preview '${lib.getExe config.programs.bat.package} -n --color=always {}'"
  ];
  historyOptions = [
    "--sort"
    "--exact"
  ];
  dirOptions = [
    "--preview '${lib.getExe pkgs.lsd} --tree | head -100'"
  ];
in
{
  programs.fzf = {
    enable = true;
    defaultCommand = fileCommand;
    defaultOptions = [
      "--style full"
      "--prompt '❯ '"
      "--marker '➤'"
      "--pointer '➜'"
      "--separator ''"
    ];
    fileWidget = {
      command = fileCommand;
      options = fileOptions;
    };
    historyWidget.options = historyOptions;
    changeDirWidget = {
      command = dirCommand;
      options = dirOptions;
    };
  };
}

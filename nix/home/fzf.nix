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
  # Home Manager 26.11 uses nested widget options; 26.05 uses flat command/options pairs.
  useNestedWidgets = lib.versionAtLeast config.home.version.release "26.11";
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
  }
  // lib.optionalAttrs useNestedWidgets {
    fileWidget = {
      command = fileCommand;
      options = fileOptions;
    };
    historyWidget.options = historyOptions;
    changeDirWidget = {
      command = dirCommand;
      options = dirOptions;
    };
  }
  // lib.optionalAttrs (!useNestedWidgets) {
    # Home Manager 26.05 removes `historyWidgetCommand`.
    fileWidgetCommand = fileCommand;
    fileWidgetOptions = fileOptions;
    historyWidgetOptions = historyOptions;
    changeDirWidgetCommand = dirCommand;
    changeDirWidgetOptions = dirOptions;
  };
}

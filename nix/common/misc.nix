{
  host,
  pkgs,
  manifest,
  ...
}:
{
  # CJK and Nerd Font glyphs for terminal and editor UIs
  fonts.packages = with pkgs; [
    nerd-fonts.jetbrains-mono
    noto-fonts-cjk-sans
  ];

  networking.hostName = host.name;
  nixpkgs.hostPlatform = host.system;
  time.timeZone = manifest.home.timeZone;
}

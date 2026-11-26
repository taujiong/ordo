{ host, ... }:
{
  # Activation runs as root; user defaults are written to this user's ~/Library/Preferences.
  # Omitting it fails the requiresPrimaryUser assertion for those defaults.
  system.primaryUser = host.primaryUser;

  system.defaults = {
    ".GlobalPreferences" = {
      "com.apple.mouse.scaling" = 0.6875;
    };
    LaunchServices = {
      LSQuarantine = false;
    };
    NSGlobalDomain = {
      AppleEnableMouseSwipeNavigateWithScrolls = true;
      AppleEnableSwipeNavigateWithScrolls = true;
      AppleICUForce24HourTime = true;
      AppleInterfaceStyleSwitchesAutomatically = true;
      ApplePressAndHoldEnabled = false;
      AppleScrollerPagingBehavior = true;
      AppleShowAllExtensions = true;
      AppleShowScrollBars = "Automatic";
      AppleSpacesSwitchOnActivate = false;
      InitialKeyRepeat = 30;
      KeyRepeat = 5;
      NSAutomaticCapitalizationEnabled = false;
      NSAutomaticDashSubstitutionEnabled = false;
      NSAutomaticPeriodSubstitutionEnabled = false;
      NSAutomaticQuoteSubstitutionEnabled = false;
      NSAutomaticSpellingCorrectionEnabled = false;
      NSDocumentSaveNewDocumentsToCloud = false;
      NSNavPanelExpandedStateForSaveMode = true;
      NSNavPanelExpandedStateForSaveMode2 = true;
      "com.apple.keyboard.fnState" = true;
      "com.apple.mouse.tapBehavior" = 1;
      "com.apple.swipescrolldirection" = true;
    };
    dock = {
      autohide = true;
      largesize = 88;
      launchanim = true;
      magnification = true;
      mineffect = "genie";
      minimize-to-application = true;
      mru-spaces = false;
      show-recents = false;
      scroll-to-open = true;
      tilesize = 72;
    };
    finder = {
      AppleShowAllExtensions = true;
      FXEnableExtensionChangeWarning = false;
      FXPreferredViewStyle = "clmv";
      ShowPathbar = true;
      ShowStatusBar = true;
      _FXShowPosixPathInTitle = true;
    };
    loginwindow = {
      GuestEnabled = false;
    };
    menuExtraClock = {
      IsAnalog = false;
      Show24Hour = true;
      ShowDate = 1;
    };
    spaces = {
      spans-displays = false;
    };
  };
}

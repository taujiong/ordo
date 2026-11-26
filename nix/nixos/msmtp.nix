{
  host,
  pkgs,
  config,
  manifest,
  ...
}:
{
  programs = {
    msmtp = {
      enable = true;
      setSendmail = true;
      accounts.default = {
        auth = true;
        tls = true;
        tls_starttls = true;
        host = manifest.static.smtp.host;
        port = manifest.static.smtp.starttlsPort;
        user = manifest.static.smtp.user;
        # Absolute path: upstream units such as mdmonitor do not get the NixOS PATH.
        passwordeval = "${pkgs.coreutils}/bin/cat ${config.sops.secrets.msmtp_smtp_password.path}";
        from = "${host.name}.host@${manifest.static.network.domain}";
      };
    };
  };

  sops.secrets = {
    msmtp_smtp_password = {
      key = "smtp_password";
      # `setSendmail` is not setuid, so non-root senders need read access.
      mode = "0444";
    };
  };
}

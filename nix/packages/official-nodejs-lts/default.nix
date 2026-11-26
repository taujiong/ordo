{
  lib,
  stdenv,
  fetchurl,
  makeWrapper,
  patchelf,
}:

# Official binary: nixpkgs-built Node breaks dsh's node-addon-require-builtin.
let
  version = "26.13.1";

  platform =
    {
      aarch64-darwin = "darwin-arm64";
      aarch64-linux = "linux-arm64";
      x86_64-linux = "linux-x64";
    }
    .${stdenv.hostPlatform.system}
      or (throw "official-nodejs-lts: unsupported system ${stdenv.hostPlatform.system}");

  hashes = {
    aarch64-darwin = "sha256-r2IC9TcKOlIJ6F3FQ3WN/Z9EyHJmJqI2cwzWA6Z6hVk=";
    aarch64-linux = "sha256-ieGFMTjbUei4LT6YupwNPylWoo5eVeobfhLSWq6S1d0=";
    x86_64-linux = "sha256-XAY+Rrqw+8HBfMRF1/8SnL3NBHG+btg7arhk+BQ7yGQ=";
  };

  # Linux only: patchelf sets an interpreter and the wrapper exports the C/C++
  # runtime. Darwin links the system libc and has no libgcc attribute.
  runtimeLibraries = lib.optionals stdenv.hostPlatform.isLinux [
    stdenv.cc.libc
    stdenv.cc.cc.lib
    stdenv.cc.cc.libgcc
  ];
in
stdenv.mkDerivation {
  pname = "official-nodejs-lts";
  inherit version;

  src = fetchurl {
    url = "https://nodejs.org/dist/v${version}/node-v${version}-${platform}.tar.xz";
    hash =
      hashes.${stdenv.hostPlatform.system}
        or (throw "official-nodejs-lts: no hash for ${stdenv.hostPlatform.system}");
  };

  nativeBuildInputs = lib.optionals stdenv.hostPlatform.isLinux [
    makeWrapper
    patchelf
  ];
  buildInputs = lib.optionals stdenv.hostPlatform.isLinux [ stdenv.cc.cc.lib ];

  dontStrip = true;
  dontPatchShebangs = true;
  dontPatchELF = true;

  installPhase = ''
    runHook preInstall
    mkdir -p $out/bin
    install -m755 bin/node $out/bin/node
    runHook postInstall
  '';

  postFixup = lib.optionalString stdenv.hostPlatform.isLinux ''
    patchelf --set-interpreter ${stdenv.cc.bintools.dynamicLinker} $out/bin/node
    wrapProgram $out/bin/node \
      --prefix LD_LIBRARY_PATH : ${lib.makeLibraryPath runtimeLibraries}
  '';

  meta = {
    description = "Official Node.js LTS runtime";
    homepage = "https://nodejs.org";
    license = lib.licenses.mit;
    mainProgram = "node";
    sourceProvenance = [ lib.sourceTypes.binaryNativeCode ];
    platforms = [
      "aarch64-darwin"
      "aarch64-linux"
      "x86_64-linux"
    ];
  };
}

{
  description = "Mise Browser - keyboard-centric, container-isolated Chromium web browser";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs }:
    let
      linuxSystems = [ "x86_64-linux" "aarch64-linux" ];
      devSystems = [ "x86_64-linux" "aarch64-linux" "aarch64-darwin" "x86_64-darwin" ];
      packageJson = builtins.fromJSON (builtins.readFile ./package.json);

      forAllSystems = systems: f:
        nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems linuxSystems (pkgs:
        let
          mise-browser = pkgs.buildNpmPackage {
            pname = "mise-browser";
            inherit (packageJson) version;

            src = pkgs.lib.cleanSource ./.;

            npmDeps = pkgs.importNpmLock {
              npmRoot = ./.;
            };
            npmConfigHook = pkgs.importNpmLock.npmConfigHook;
            npmFlags = [ "--omit=dev" "--ignore-scripts" ];
            dontNpmBuild = true;

            env = {
              ELECTRON_SKIP_BINARY_DOWNLOAD = "1";
            };

            nativeBuildInputs = [ pkgs.makeWrapper ];

            installPhase = ''
              runHook preInstall

              local appDir="$out/share/mise-browser"
              mkdir -p "$appDir"

              cp -r \
                main.js main preload.js webview-preload.js hinter.js security.js \
                keybinds.js adblocker-build.js adblocker-worker.js userContent.js \
                diagnostics.js index.html style.css styles renderer.js templates \
                modules assets package.json node_modules \
                "$appDir/"

              # Launch with system Electron and enable Wayland Ozone flags when requested
              makeWrapper ${pkgs.electron}/bin/electron "$out/bin/mise-browser" \
                --add-flags "$appDir" \
                --add-flags "\''${NIXOS_OZONE_WL:+\''${WAYLAND_DISPLAY:+--ozone-platform-hint=auto --enable-features=WaylandWindowDecorations}}"

              install -Dm644 mise-browser.desktop "$out/share/applications/mise-browser.desktop"
              install -Dm644 assets/io.github.rakosn1cek.mise-browser.metainfo.xml \
                "$out/share/metainfo/io.github.rakosn1cek.mise-browser.metainfo.xml"
              install -Dm644 assets/icons/Mise-logo48.png \
                "$out/share/icons/hicolor/48x48/apps/mise-browser.png"
              install -Dm644 assets/icons/Mise-logo128.png \
                "$out/share/icons/hicolor/128x128/apps/mise-browser.png"
              install -Dm644 assets/icons/Mise-logo256.png \
                "$out/share/icons/hicolor/256x256/apps/mise-browser.png"

              runHook postInstall
            '';

            meta = with pkgs.lib; {
              description = "Keyboard-centric, container-isolated Chromium web browser engineered for Linux";
              homepage = "https://misebrowser.com/";
              license = licenses.gpl3Plus;
              mainProgram = "mise-browser";
              platforms = linuxSystems;
            };
          };
        in
        {
          inherit mise-browser;
          default = mise-browser;
        });

      apps = forAllSystems linuxSystems (pkgs: {
        default = {
          type = "app";
          program = "${self.packages.${pkgs.stdenv.hostPlatform.system}.mise-browser}/bin/mise-browser";
        };
      });

      devShells = forAllSystems devSystems (pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.nodejs_22
            pkgs.git
          ] ++ pkgs.lib.optionals pkgs.stdenv.isLinux [
            pkgs.electron
          ];

          env = {
            ELECTRON_SKIP_BINARY_DOWNLOAD = "1";
          } // pkgs.lib.optionalAttrs pkgs.stdenv.isLinux {
            ELECTRON_EXEC_PATH = "${pkgs.electron}/bin/electron";
          };

          shellHook = ''
            echo "Mise Browser Nix devShell ready."
            echo "Run 'npm test' for tests, 'npm run docs:build' for docs, or 'electron . --log-level=3' to launch."
          '';
        };
      });

      overlays.default = final: prev: {
        mise-browser = self.packages.${final.stdenv.hostPlatform.system}.mise-browser;
      };
    };
}

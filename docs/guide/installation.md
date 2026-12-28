# Installation & Setup

Mise is designed to be efficient, modular, and easy to run across Linux, macOS, and Windows. You can download pre-built self-contained binaries directly from GitHub Releases or run from source.

---

## Pre-Built Executables

Official releases and cryptographic checksums are published for every tagged version on the [GitHub Releases page](https://github.com/Rakosn1cek/Mise-browser/releases).

### Arch Linux (AUR)

Mise Browser is available on the Arch User Repository as `mise-browser-bin`.

Install using your preferred AUR helper:

```bash
yay -S mise-browser-bin
```

Or with `paru`:

```bash
paru -S mise-browser-bin
```

Alternatively, build and install manually with `makepkg`:

```bash
git clone https://aur.archlinux.org/mise-browser-bin.git
cd mise-browser-bin
makepkg -si
```

### NixOS / Nix Flakes

Run Mise Browser directly on NixOS or any Nix-enabled distribution:

```bash
nix run github:Rakosn1cek/Mise-browser
```

To add Mise Browser declaratively to a NixOS system or Home Manager configuration, add the repository as a flake input:

```nix
inputs.mise-browser.url = "github:Rakosn1cek/Mise-browser";
```

Then include `inputs.mise-browser.packages.${pkgs.system}.default` in `environment.systemPackages` or `home.packages`.

For local development and testing on NixOS, use the included development shell (pairing with `mpv` and `yt-dlp` on your system if you use Media Offload):

```bash
nix develop
electron . --log-level=3
```

### Linux (Distro-Agnostic AppImage & Tarball)

The AppImage runs out of the box on Ubuntu, Debian, Fedora, Arch Linux, openSUSE, and any standard modern Linux distribution without package managers or root privileges.

1. Download the latest `Mise.Browser-<version>.AppImage` (or standalone tarball `mise-browser-<version>.tar.gz`).
2. Make the file executable:
   ```bash
   chmod +x Mise.Browser-*.AppImage
   ```
3. Run the AppImage directly:
   ```bash
   ./Mise.Browser-*.AppImage
   ```

The AppImage uses the static AppImage runtime, so it does not need `libfuse2`. It only requires FUSE, which almost every desktop distribution provides through `fuse3`. On systems without FUSE (such as minimal containers), execute the AppImage with the extract-and-run argument or unpack the package contents directly.

For desktop launcher integration, move the AppImage into `~/Applications/` or register it with a tool like `AppImageLauncher` (v3 or later).

### macOS (DMG & Zip)

1. Download the Apple Silicon (`arm64`) package from GitHub Releases:
   - DMG installer: `Mise.Browser-<version>-arm64.dmg`
   - Standalone ZIP bundle: `Mise.Browser-<version>-arm64-mac.zip`
2. Open the `.dmg` file and drag **Mise Browser** into your **Applications** folder.
3. **First-Launch Note**: Because independent open-source projects do not carry paid enterprise code-signing certificates, macOS Gatekeeper may present an unverified developer dialog. Right-click **Mise Browser** in Finder and select **Open**, or run the following command in Terminal:
   ```bash
   xattr -cr "/Applications/Mise Browser.app"
   ```

### Windows (Setup Installer & Portable ZIP)

1. Download either release artefact (`Mise-Browser-Setup-<version>.exe` for the NSIS Setup installer or `Mise.Browser-<version>-win.zip` for the standalone extract-and-run archive from GitHub Releases).
2. **First-Launch Note**: Windows SmartScreen may present a *"Windows protected your PC"* banner on freshly released binaries. Click **More info** followed by **Run anyway**.

---

## Verifying Checksums

Every release includes a published `SHA256SUMS.txt` file containing cryptographic hashes for all released packages.

To verify download authenticity:

```bash
sha256sum -c SHA256SUMS.txt
```

Verify that your downloaded file outputs `OK`.

---

## Updating Mise

Mise includes an integrated background delta update subsystem powered by `electron-updater` that streams differential patches directly from official GitHub Releases:

- **Automated Background Delta Updates**: Shortly after startup, packaged builds check the release feed (`latest-linux.yml`, `latest.yml`, or `latest-mac.yml`). When a newer version is published, Mise automatically streams only the changed binary blocks in the background (using AppImage `zsync`, Windows NSIS blockmaps, or macOS ZIP/Sparkle differential packages) without interrupting your browsing session.
- **Restart Notification Pill**: Once verification completes, a subtle `⟳ Restart to update` pill appears in the bottom status bar (`#StatusBar`). Click it at your convenience to restart and apply the update seamlessly.
- **Manual Check**: Run **Check for Updates** in the Command Centre (`Ctrl+P`) or click the **Check for Updates** button in Preferences (`Ctrl+H`).
- **Package Manager & Source Installs**:
  - **Arch Linux (AUR)**: Update alongside system packages (`yay -Syu` or `paru`).
  - **NixOS / Nix Flakes**: Run `nix flake update mise-browser` and rebuild your system or profile.
  - **Linux AppImage / macOS / Windows**: Automatic in-app background delta updates handle upgrades automatically once installed (on Windows, auto-updates apply to NSIS Setup installations; portable `.zip` builds update manually); standalone installers remain available on GitHub Releases.
  - **Source Installs**: Unpackaged source builds bypass live downloads cleanly and update via `git pull && npm install` in your repository folder.

---

## Running from Source

If you prefer building and executing directly from source on Linux:

### Prerequisites

Ensure your system has `Node.js` (v20 or newer) and `npm` installed.

On Arch Linux:
```bash
sudo pacman -S nodejs npm
```

Ensure you have a terminal emulator installed for the clipboard-mediated terminal features (such as `kitty`, `alacritty`, `foot`, `st`, or `xterm`).

### Setup & Launch

1. Clone the repository and navigate into the project directory:
   ```bash
   git clone https://github.com/Rakosn1cek/Mise-browser.git
   cd Mise-browser
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Launch Mise Browser:
   ```bash
   npm start
   ```

Alternatively, you can run the provided launcher script:
```bash
chmod +x launch.sh
./launch.sh
```

---

## Desktop Environment Integration (Source Installs)

To integrate a source install directly into your desktop application launcher (such as Rofi, Wofi, or your desktop application menu) and deploy icons:

```bash
npm run install-desktop
```

This installs `mise-browser.desktop` into `~/.local/share/applications/`, AppStream metainfo into `~/.local/share/metainfo/`, and deploys icons across 48x48, 128x128, and 256x256 resolutions to `~/.local/share/icons/hicolor/`.

---

## Widevine DRM & Media Playback

Due to proprietary licensing restrictions, open-source browsers cannot bundle Google Widevine Content Decryption Module (CDM) binaries directly. Mise includes an automated detection helper that scans standard host locations on startup.

### Linux
Mise automatically inspects host directories on startup for `libwidevinecdm.so` and `manifest.json`:
- Google Chrome: `/opt/google/chrome/WidevineCdm`
- Distribution packages: `/usr/lib/chromium/WidevineCdm`, `/usr/lib/widevine`
- User library directories: `~/.config/google-chrome/WidevineCdm`, `~/.local/lib/widevine`

To enable protected media playback (such as Spotify Web Player or DRM video streams):
- **Arch Linux**: Install `widevine` or `chromium-widevine` from the AUR:
  ```bash
  yay -S widevine
  ```
- **Other Distributions**: Install Google Chrome, or set the `WIDEVINE_CDM_PATH` environment variable pointing to your CDM directory.

You can verify detection status at any time in the Diagnostics overlay (via Command Centre `Ctrl+P` -> **Open Diagnostics & System Health**, or in Preferences `Ctrl+H` -> **Diagnostics & System Health**).

### macOS & Windows
On macOS and Windows, Google enforces Verified Media Path (VMP) code-signing signatures. Protected DRM playback cannot function in vanilla open-source Electron builds on these operating systems. Mise detects this platform boundary and reports the status cleanly in Diagnostics without errors.

---

## Configuration Location

All runtime configuration and persistent session data are stored locally in standard Linux XDG format:

```text
~/.config/mise-browser/
├── config.json             # Core engine and preference settings
├── keybinds.json           # Customisable keyboard shortcuts map
├── session.json            # Workspaces, open tabs, titles, and scroll offsets
├── permissions.json        # Granular per-domain hardware sensor permissions
├── notifications.json      # Persisted notification and activity feed (max 50)
├── recent-downloads.json   # Canonical realpath allowlist for recent downloads
├── bookmarks.json          # Saved browser bookmarks
├── quickmarks.json         # Single-key jump assignments
├── history.json            # Actionable history entries
├── notes/                  # Local Markdown notes folder
└── reminders/              # Local scheduled reminder records
```

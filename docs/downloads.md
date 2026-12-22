# Download Mise Browser

**Latest Release: v1.14.0** • [View Release Notes](/releases) • [All GitHub Releases](https://github.com/Rakosn1cek/Mise-browser/releases)

Pre-built standalone binaries are published for **Linux**, **Windows**, and **macOS** on every tagged release.

***

<div class="download-grid">
  <div class="download-card">
    <h3>Linux</h3>
    <p>Portable AppImage (<code>x64</code>), standalone tarball, or native Arch Linux AUR package.</p>
    <div class="dl-actions">
      <a class="dl-btn dl-btn-primary" href="https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.14.0/Mise.Browser-1.14.0.AppImage">Download AppImage (x64)</a>
      <a class="dl-btn" href="https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.14.0/mise-browser-1.14.0.tar.gz">Download Tarball (.tar.gz)</a>
    </div>
  </div>

  <div class="download-card">
    <h3>Windows</h3>
    <p>NSIS Desktop Installer (<code>x64</code>) or extract-and-run Portable ZIP archive.</p>
    <div class="dl-actions">
      <a class="dl-btn dl-btn-primary" href="https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.14.0/Mise.Browser.Setup.1.14.0.exe">Download Setup (.exe)</a>
      <a class="dl-btn" href="https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.14.0/Mise.Browser-1.14.0-win.zip">Download Portable (.zip)</a>
    </div>
  </div>

  <div class="download-card">
    <h3>macOS (Apple Silicon)</h3>
    <p>DMG installer or standalone ZIP bundle for Apple Silicon (<code>arm64</code>) Macs.</p>
    <div class="dl-actions">
      <a class="dl-btn dl-btn-primary" href="https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.14.0/Mise.Browser-1.14.0.dmg">Download DMG (arm64)</a>
      <a class="dl-btn" href="https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.14.0/Mise.Browser-1.14.0-mac.zip">Download ZIP (arm64)</a>
    </div>
  </div>

  <div class="download-card">
    <h3>macOS (Intel)</h3>
    <p>DMG installer or standalone ZIP bundle for Intel (<code>x64</code>) Macs.</p>
    <div class="dl-actions">
      <a class="dl-btn dl-btn-primary" href="https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.14.0/Mise.Browser-1.14.0.dmg">Download DMG (x64)</a>
      <a class="dl-btn" href="https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.14.0/Mise.Browser-1.14.0-mac.zip">Download ZIP (x64)</a>
    </div>
  </div>
</div>

***

## Windows: Installing Unsigned Builds (SmartScreen)

::: warning UNSIGNED BUILD NOTICE (WINDOWS SMARTSCREEN)
Mise Browser is an independent open-source project and does not currently carry a paid Extended Validation (EV) code-signing certificate. Because of this, Windows Defender SmartScreen may flag freshly released installers or portable binaries with a *"Windows protected your PC"* prompt.
:::

To install and run Mise Browser anyway:

1. Download **Mise.Browser.Setup.1.14.0.exe** (or **Mise.Browser-1.14.0-win.zip**) and verify its hash against `SHA256SUMS.txt` below if desired.
2. When the SmartScreen banner appears, click **More info**.
3. Click **Run anyway** to launch the installer or browser.

***

## macOS: Installing Unsigned Builds (Gatekeeper)

::: warning UNSIGNED BUILD NOTICE (MACOS GATEKEEPER)
Because Mise Browser is not signed with a paid Apple Developer ID certificate, macOS Gatekeeper may display an *"unidentified developer"* or *"cannot be opened"* warning on first launch.
:::

To open Mise Browser on macOS:

1. Open the `.dmg` file and drag **Mise Browser** into your **Applications** folder.
2. Right-click (or Control-click) **Mise Browser** in **Applications** and choose **Open**, then confirm **Open** in the dialog.
3. Alternatively, clear the macOS quarantine attribute from Terminal:
   ```bash
   xattr -cr "/Applications/Mise Browser.app"
   ```

***

## Linux: Quick Launch & Arch AUR

### Arch Linux (AUR)

Install directly using your preferred AUR helper:

```bash
yay -S mise-browser-bin
# or
paru -S mise-browser-bin
```

### NixOS (Flakes)

Run directly or install into your profile via Nix Flakes:

```bash
nix run github:Rakosn1cek/Mise-browser
# or
nix profile install github:Rakosn1cek/Mise-browser
```

### AppImage

```bash
chmod +x Mise.Browser-1.14.0.AppImage
./Mise.Browser-1.14.0.AppImage
```

The AppImage uses the static AppImage runtime and does not require `libfuse2` (only standard `fuse3`). For full setup instructions, desktop launcher integration, and Widevine DRM configuration, see the [Installation & Setup Guide](/guide/installation).

***

## Verify Download Integrity

Every release includes a signed-off `SHA256SUMS.txt` file containing cryptographic SHA-256 hashes for all binaries:

<div class="dl-actions" style="margin: 12px 0;">
  <a class="dl-btn" href="https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.14.0/SHA256SUMS.txt">Download SHA256SUMS.txt</a>
</div>

Place `SHA256SUMS.txt` in the same directory as your downloaded package and run:

```bash
sha256sum -c SHA256SUMS.txt
```

### Linux Provenance, Keyless Cosign & SBOM Verification

Linux release artefacts (`.AppImage`, `.tar.gz`) and `SHA256SUMS.txt` include SLSA Build Provenance attestations, keyless Cosign `.bundle` signatures, and an SPDX SBOM (`mise-browser-sbom.spdx.json`):

```bash
# Verify GitHub SLSA Build Provenance
gh attestation verify Mise.Browser-1.14.0.AppImage --repo Rakosn1cek/Mise-browser

# Verify keyless Cosign signature bundle
cosign verify-blob \
  --bundle Mise.Browser-1.14.0.AppImage.bundle \
  --certificate-identity-regexp '^https://github\.com/Rakosn1cek/Mise-browser/\.github/workflows/release\.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  Mise.Browser-1.14.0.AppImage
```

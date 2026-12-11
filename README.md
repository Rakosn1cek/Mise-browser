# Mise Browser

> An efficient, keyboard-first, and container-isolated web browser engineered specifically for low-resource and fanless Linux hardware.

[![Latest Release](https://img.shields.io/github/v/release/Rakosn1cek/Mise-browser?logo=github&label=release)](https://github.com/Rakosn1cek/Mise-browser/releases/latest)
[![Documentation](https://img.shields.io/badge/docs-GitHub_Pages-blue.svg)](https://rakosn1cek.github.io/Mise-browser/)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

Named after the Czech word for *"mission"*, Mise leverages the Chromium rendering engine wrapped inside a streamlined Electron framework to minimise system overhead while delivering a fast, isolated web experience without mouse dependency.

📖 **Official Documentation**: [https://rakosn1cek.github.io/Mise-browser/](https://rakosn1cek.github.io/Mise-browser/)  
📦 **Download Packages (v1.10.2)**: [GitHub Releases](https://github.com/Rakosn1cek/Mise-browser/releases/latest) • [AUR Package](https://aur.archlinux.org/packages/mise-browser-bin) • [Direct Package Links](#downloads)

![Mise Browser Dual-Split View](docs/public/screenshots/split-view.webp)

***

## Key Highlights

* **True Tab Hibernation**: Detaches idle `<webview>` tags completely from the DOM across all workspaces, terminating idle Chromium renderer processes and reducing RAM usage by 60% or more. Live URLs, page titles, and scroll offsets are restored on demand.
* **Auto-Collapsing Vertical Strip**: The vertical sidebar collapses into a 36px icon strip displaying workspace badges and tab favicons, expanding smoothly as an overlay on hover or via shortcut without triggering webview layout shifts.
* **Multi-Account Container Partitions**: Each workspace runs in its own isolated Electron persistent partition (`persist:work`, `persist:personal`), preventing cookie cross-contamination across accounts, with live stored cookie auditing and on-demand container purging in the Workspace Dashboard.
* **Mouse-Free Navigation**: Complete keyboard control via Link Hints, Vim-style in-page search (`n`/`N` navigation, live match counters, and SmartCase), centered status bar address bar with search aliases, offline Zen Bento New Tab Deck (`Ctrl + T`), background link tab option, and an in-app Keybind Editor synced to `keybinds.json`.
* **Ephemeral Tab Peek ("Glance")**: Floating, movable link preview window (`Shift + Click` or `gh` hint) with minimise/maximise and navigation controls, dismissing on `Escape` without memory residue, or promoting to a permanent tab with `Ctrl + Enter`.
* **Clipboard-Mediated Terminal Handshake & Mise Sentinel**: High-risk script execution and raw web commands are sanitised against pastejacking and staged cleanly onto your clipboard for deliberate review in an external terminal, backed by the native **Mise Sentinel** security suite (replacing legacy `oversight` auto-prefixing).
* **Native Privacy, Threat Shield, URL Tracking Protection, Translation, TLS Inspector, DoH & WebRTC Control**: Built-in request interception blocks trackers, telemetry, and advertisements without heavy third-party extensions, paired with a local Malware & Phishing Threat Shield (HaGeZi TIF, enabled by default), opt-in URL Tracking Protection, opt-in zero-trust selection and Reader View translation, interactive X.509 Site Certificate Inspector (`Ctrl + Shift + K`), DNS-over-HTTPS resolver selection, granular WebRTC leak controls, and selective whitelisting for trusted services.
* **Local User Scripts & Styles**: Direct native injection of `.user.js` and `.user.css` files directly from `~/.config/mise-browser/` with inotify watching and live CSS hot-reloading, avoiding the heavy memory overhead of full WebExtensions.
* **Low-Resource Media Offload**: Offload YouTube videos and web media directly into native `mpv` player with `yt-dlp` extraction and hardware acceleration (VA-API / VDPAU), eliminating Chromium video decoding overhead and saving memory on fanless Linux hardware.
* **Power Tools**: Local-first Markdown Notes & Reminders manager (`Ctrl + N`) with `Ctrl + Shift + C` selection clipping, bookmarks, quickmarks, actionable history overlay, kernel-accurate Linux Task Manager (`Ctrl + Shift + T`) with per-workspace disk cache inspection and optional cache purge on close, persisted Notifications & Activity overlay (`Ctrl + Shift + N`), Zero-Cloud Send to Mobile QR sharing (`Ctrl + Shift + M`), and a full-page Command Centre.

***

## Security & Release Cadence

Security, isolation, and upstream dependency freshness are foundational principles for Mise:

* **Scheduled Release Cadence & Zero-Day Hotfixes**: Mise tracks upstream Electron and Chromium updates and security patches daily. Routine engine bumps and validated features are batched into scheduled Sunday releases (transitioning to a bi-weekly cadence in the Discovery Phase), while critical zero-day vulnerabilities bypass the schedule and deploy immediately.
* **Seamless Background Delta Updates**: Packaged builds stream differential updates in the background via `electron-updater` (AppImage `zsync`, Windows NSIS blockmaps, and macOS ZIP/Sparkle) and surface a non-intrusive `⟳ Restart to update` pill in the status bar when ready to install.
* **Engine Version Verification**: Active Mise, Electron, and Chromium runtime versions are visible directly within the Preferences overlay (`Ctrl + H`) and the Welcome view.
* **Strict Process Sandboxing**: Webviews run with `contextIsolation: true`, `nodeIntegration: false`, and Chromium sandboxing enabled, guarded by a minimal IPC whitelist.
* **Granular Permission Vault & Zero-Trust Isolation**: Hardware access (camera, microphone, geolocation, and clipboard) is isolated in a per-domain Permissions Vault with interactive status bar inspection and an unconditional Zero-Trust lockdown in Private Profile.
* **Zero-Trust Local File Policy & Configurable Document Viewing**: Local filesystem access is restricted to offline PDF rendering by default. An optional security toggle in Preferences allows viewing local documents (`.html`, `.htm`, `.xhtml`, `.txt`, `.svg`) with strict path sanitisation, directory confinement away from system paths (`/etc`, `/proc`, `/sys`) and credential stores, and unconditional binary blocking.
* **Local Data Ownership & Zero Password Vault Targets**: Plaintext JSON configuration, notes, and history files are stored locally under user-only permissions (`0600`). Mise deliberately excludes built-in password managers, eliminating browser credential harvesting by infostealer malware. Session cookies are encrypted via host OS keyrings.
* **Responsible Disclosure**: See the [Security Policy](SECURITY.md) for vulnerability disclosure guidelines via GitHub Security Advisories.

***

## Downloads

Pre-built standalone binaries and packages are compiled and published for Linux, macOS, and Windows with each release.

> **Latest Release**: [**v1.10.2**](https://github.com/Rakosn1cek/Mise-browser/releases/latest) • [All Releases & Release Notes](https://github.com/Rakosn1cek/Mise-browser/releases)

| Platform | Format | Architecture | Direct Download | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Arch Linux** | AUR | x86_64 | [mise-browser-bin](https://aur.archlinux.org/packages/mise-browser-bin) | Native Arch package (`yay -S mise-browser-bin`) |
<<<<<<< HEAD
<<<<<<< HEAD
| **Linux** | AppImage | x64 | [Mise.Browser-1.10.2.AppImage](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/Mise.Browser-1.10.2.AppImage) | Portable executable (`chmod +x` and run) |
| **Linux** | tar.gz | x64 | [mise-browser-1.10.2.tar.gz](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/mise-browser-1.10.2.tar.gz) | Standalone tarball archive |
| **macOS** | DMG | Apple Silicon (arm64) | [Mise.Browser-1.10.2-arm64.dmg](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/Mise.Browser-1.10.2-arm64.dmg) | Drag and drop installer |
| **macOS** | ZIP | Apple Silicon (arm64) | [Mise.Browser-1.10.2-arm64-mac.zip](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/Mise.Browser-1.10.2-arm64-mac.zip) | Standalone application bundle |
| **Windows** | Setup EXE | x64 | [Mise.Browser.Setup.1.10.2.exe](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/Mise.Browser.Setup.1.10.2.exe) | NSIS desktop installer |
| **Windows** | Portable ZIP | x64 | [Mise.Browser-1.10.2-win.zip](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/Mise.Browser-1.10.2-win.zip) | Extract and run without installation |
| **Integrity** | Checksums | All | [SHA256SUMS.txt](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/SHA256SUMS.txt) | Cryptographic SHA-256 hash list |
=======
| **Linux** | AppImage | x64 | [Mise.Browser-1.10.2.AppImage](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/Mise.Browser-1.10.2.AppImage) | Portable executable (`chmod +x` and run) |
| **Linux** | tar.gz | x64 | [mise-browser-1.10.2.tar.gz](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/mise-browser-1.10.2.tar.gz) | Standalone tarball archive |
| **macOS** | DMG | Apple Silicon (arm64) | [Mise.Browser-1.10.2-arm64.dmg](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/Mise.Browser-1.10.2-arm64.dmg) | Drag and drop installer |
| **macOS** | ZIP | Apple Silicon (arm64) | [Mise.Browser-1.10.2-arm64-mac.zip](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/Mise.Browser-1.10.2-arm64-mac.zip) | Standalone application bundle |
| **Windows** | Setup EXE | x64 | [Mise.Browser.1.10.1.exe](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.1/Mise.Browser.1.10.1.exe) | NSIS desktop installer |
| **Windows** | Portable EXE | x64 | [Mise.Browser.1.10.1.exe](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.1/Mise.Browser.1.10.1.exe) | Portable binary without installation |
| **Integrity** | Checksums | All | [SHA256SUMS.txt](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/SHA256SUMS.txt) | Cryptographic SHA-256 hash list |
>>>>>>> main
=======
| **Linux** | AppImage | x64 | [Mise.Browser-1.10.2.AppImage](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/Mise.Browser-1.10.2.AppImage) | Portable executable (`chmod +x` and run) |
| **Linux** | tar.gz | x64 | [mise-browser-1.10.2.tar.gz](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/mise-browser-1.10.2.tar.gz) | Standalone tarball archive |
| **macOS** | DMG | Apple Silicon (arm64) | [Mise.Browser-1.10.2-arm64.dmg](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/Mise.Browser-1.10.2-arm64.dmg) | Drag and drop installer |
| **macOS** | ZIP | Apple Silicon (arm64) | [Mise.Browser-1.10.2-arm64-mac.zip](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/Mise.Browser-1.10.2-arm64-mac.zip) | Standalone application bundle |
| **Windows** | Setup EXE | x64 | [Mise.Browser.1.10.2.exe](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/Mise.Browser.1.10.2.exe) | NSIS desktop installer |
| **Windows** | Portable EXE | x64 | [Mise.Browser.1.10.2.exe](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/Mise.Browser.1.10.2.exe) | Portable binary without installation |
| **Integrity** | Checksums | All | [SHA256SUMS.txt](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.10.2/SHA256SUMS.txt) | Cryptographic SHA-256 hash list |
>>>>>>> main

### Arch Linux (AUR)

```bash
yay -S mise-browser-bin
# or
paru -S mise-browser-bin
```

### Quick Run (Linux AppImage)

```bash
chmod +x Mise.Browser-1.10.2.AppImage
./Mise.Browser-1.10.2.AppImage
```

No `libfuse2` is needed. On systems without FUSE, execute the AppImage with the extract-and-run argument or unpack package contents directly.

### Verifying Package Integrity

Download `SHA256SUMS.txt` into the same folder as your downloaded package and run:

```bash
sha256sum -c SHA256SUMS.txt
```

For full installation guides and platform configurations, visit the [Installation Guide](https://rakosn1cek.github.io/Mise-browser/guide/installation).

***

## Quick Start (Running from Source)

For developers and contributors running Mise directly from the repository:

### Prerequisites
* Linux (recommended), macOS, or Windows
* `Node.js` (v20+ recommended) and `npm`
* A terminal emulator (e.g. Kitty, Alacritty, Foot, st, xterm)

### Clone & Launch

```bash
# Clone the repository
git clone git@github.com:Rakosn1cek/Mise-browser.git
cd Mise-browser

# Install dependencies
npm install

# Start the browser
npm start
```

On Linux systems, you can also launch directly using the helper script:
```bash
./launch.sh
```

***

## Documentation

Comprehensive user guides and configuration references are hosted on the GitHub Pages site:

* [Getting Started & Philosophy](https://rakosn1cek.github.io/Mise-browser/guide/getting-started)
* [Mouse-Free Navigation & Link Hints](https://rakosn1cek.github.io/Mise-browser/guide/navigation)
* [Workspaces & Multi-Account Containers](https://rakosn1cek.github.io/Mise-browser/guide/workspaces-and-containers)
* [True Tab Hibernation Guide](https://rakosn1cek.github.io/Mise-browser/guide/tab-hibernation)
* [Local User Scripts & Styles Guide](https://rakosn1cek.github.io/Mise-browser/guide/user-scripts-and-styles)
* [Terminal Security & Mise Sentinel](https://rakosn1cek.github.io/Mise-browser/guide/terminal-oversight)
* [Mise Sentinel Security Suite Guide](https://rakosn1cek.github.io/Mise-browser/guide/mise-sentinel) ([Mise-Sentinel.md](Mise-Sentinel.md))
* [Keyboard Shortcuts Reference](https://rakosn1cek.github.io/Mise-browser/reference/keybinds)
* [Configuration Files Reference](https://rakosn1cek.github.io/Mise-browser/reference/configuration)

***

## Mise Sentinel Security Suite (Migrating from Oversight)

Mise never executes shell commands directly or automatically in the background. When terminal operations are triggered, commands are sanitised and copied cleanly to the system clipboard and an empty, unmanaged terminal emulator is spawned.

Active script AST scanning, local signature matching, and binary/document/archive dissection are now provided natively by **Mise Sentinel** (`main/sentinel/*`), running inside an isolated `worker_threads` worker with zero idle overhead when disabled. See [Mise-Sentinel.md](Mise-Sentinel.md) or the [Mise Sentinel Security Suite Guide](https://rakosn1cek.github.io/Mise-browser/guide/mise-sentinel) for complete usage instructions.

* **Migration from Oversight**: Earlier Mise releases automatically prefixed high-risk commands with `oversight` for the optional external [Oversight](https://github.com/Rakosn1cek/oversight) Rust CLI. Automatic `oversight` prefixing has been removed to avoid collisions with Mise Sentinel and allow clean clipboard staging; users who still have Oversight installed can continue to invoke `oversight ...` manually.

***

## Project Policies

* [Privacy Policy](PRIVACY.md) (Zero telemetry, container isolation, and local data ownership)
* [Security Policy](SECURITY.md) (Process sandboxing, threat model, and responsible disclosure)
* [AI Policy](AI_POLICY.md) (Human architecture governance and zero runtime AI integration)

***

## Community & Discussion

* [Matrix Community (#mise-browser:matrix.org)](https://matrix.to/#/#mise-browser:matrix.org)
* [Discord](https://discord.gg/zR4H7PNWJu)
* [Email Developer (rakosn1cek@zohomail.eu)](mailto:rakosn1cek@zohomail.eu?subject=%5BMise%20Browser%20Feedback%5D)
* [GitHub Discussions](https://github.com/Rakosn1cek/Mise-browser/discussions)
* [Reddit (r/mise_browser)](https://www.reddit.com/r/mise_browser/)
* [Mastodon (@misebrowser@mastodon.social)](https://mastodon.social/@misebrowser)

***

## Licence

This project is licensed under the terms of the GNU General Public Licence v3.0 (or any later version). See the [LICENSE](LICENSE) file for details.

### Brand & Naming Notice

In accordance with Section 7 of the GNU General Public Licence v3.0, the source code licence does not grant permission to use the names **"Mise"**, **"Mise Browser"**, **"Mise Sentinel"**, or the project logo ([logo.png](logo.png)) on modified forks or unofficial distributions. You are free to fork, modify, and redistribute the code under GPLv3, provided that modified or unofficial builds use a distinct name and branding and do not point to official Mise update or signed rule feed endpoints.

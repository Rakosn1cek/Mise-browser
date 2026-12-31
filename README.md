# Mise Browser

> A keyboard-first Chromium browser that cuts idle RAM by 60%+ through true tab hibernation, isolates accounts in discrete containers, and defends downloads locally with zero AI sidebars, cloud accounts, or telemetry.

[![Latest Release](https://img.shields.io/github/v/release/Rakosn1cek/Mise-browser?logo=github&label=release)](https://github.com/Rakosn1cek/Mise-browser/releases/latest)
[![Documentation](https://img.shields.io/badge/docs-GitHub_Pages-blue.svg)](https://misebrowser.com/)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
[![Buy Me A Coffee](https://img.shields.io/badge/Buy_Me_a_Coffee-7aa2f7?logo=buy-me-a-coffee&logoColor=16161e)](https://www.buymeacoffee.com/Rakosn1cek)

Named after the Czech word for *"mission"* (pronounced *mee-seh*), Mise pairs modern Chromium web compatibility with a lean, inspectable architecture designed for intentional, mouse-free browsing across Linux, macOS, and Windows.

📖 **Official Documentation**: [https://misebrowser.com/](https://misebrowser.com/)  
📦 **Download Packages (v1.17.1)**: [GitHub Releases](https://github.com/Rakosn1cek/Mise-browser/releases/latest) • [AUR Package](https://aur.archlinux.org/packages/mise-browser-bin) • [Direct Package Links](#downloads) • [Contributing](CONTRIBUTING.md)

![Mise Browser Dual-Split View](docs/public/screenshots/split-view.webp)

***

## Why Mise?

* **True Tab Hibernation**: Detaches idle tabs completely from the DOM across all workspaces, terminating idle renderer processes and cutting RAM usage by 60% or more whilst restoring URLs, titles, and scroll positions on demand.
* **Mouse-Free Vim Workflow**: Modal Vim navigation, Link Hints (`f`), ephemeral Glance tab peeks (`gh` / `Shift + Click`), Vim-style in-page search (`/`), split view, and Zen Mode (`z`).
* **Multi-Account Containers**: Isolates every workspace in its own persistent partition (`persist:work`, `persist:personal`) with live cookie auditing and one-click purging.
* **Local-Only Threat Defence (Mise Sentinel)**: Built-in static and dynamic threat analysis for downloads, pastes, `PKGBUILD`s, and user scripts running inside an isolated local worker with zero cloud calls or telemetry.
* **Lean & Uncluttered by Design**: No AI sidebars, no telemetry, no forced cloud sync, no built-in password vault, and no extension-store bloat. Built for developers, Linux/tiling WM users (Hyprland, Sway, i3), and anyone who wants a calmer, faster browser on Linux, macOS, or Windows.

<details>
<summary><strong>Full Feature Breakdown</strong></summary>

* **True Tab Hibernation**: Detaches idle `<webview>` tags completely from the DOM across all workspaces, terminating idle renderer processes and cutting RAM usage by 60% or more while restoring URLs, titles, and scroll positions on demand.
* **Auto-Collapsing Vertical Strip & Zen Mode**: Collapses into a 36px icon strip and expands on hover or shortcut without layout shifts, with drag-to-resize width (`180px` to `420px`), compact pinned tabs, customisable Top and Bottom navigation strips (19 controls, floating overflow, auto-hiding notifications bell), inline tab renaming (`F2`), and full Zen Mode (`z`).
* **Multi-Account Container Partitions**: Isolates each workspace in its own persistent Electron partition (`persist:work`, `persist:personal`) with live cookie auditing and on-demand container purging.
* **Mouse-Free Navigation**: Customisable Vim NORMAL mode keybinds, Link Hints (`f`), Vim-style in-page search (`/` with `n`/`N` and SmartCase), moveable address bar placement, restore last closed tab (`Ctrl + Shift + R` / `u`), offline Zen Bento New Tab Deck (`Ctrl + T`), and an interactive Keybind Editor synced to `keybinds.json`.
* **Ephemeral Tab Peek ("Glance")**: Floating link preview window (`Shift + Click` or `gh` hint) that dismisses on `Escape` without memory residue or promotes to a permanent tab with `Ctrl + Enter`.
* **Clipboard-Mediated Terminal Handshake & Mise Sentinel**: Stages high-risk commands cleanly onto the clipboard for deliberate terminal review, backed by **Mise Sentinel** local-only static and dynamic threat analysis (enabled by default with zero idle overhead and a Preferences opt-out, featuring workspace security postures, macOS/Windows dissectors, DevShield AUR `PKGBUILD` and GitHub/GitLab `SHA256SUMS` verification, UserScript pre-flight AST auditing, live form-skimmer protection, local CDR download sanitisation, and PII-scrubbed audit receipts).
* **Signed Privacy & Threat Shields**: Built-in Ghostery filtering, Cookie Banner Blocking, local Threat Shield (Standard and Strict tiers with `ETag`/`304` conditional updates, Ed25519-signed manifests, and compact delta updates), opt-in URL Tracking Protection, opt-in YouTube in-browser ad mitigation and SponsorBlock, DoH, per-partition Proxy and PAC routing, WebRTC leak controls, and X.509 Site Certificate Inspector (`Ctrl + Shift + K`).
* **System Policy & Preferences Lock**: OS-level `/etc/mise-browser/policies.json` enforcement and a local Preferences Lock modal (`Ctrl + H`) for locked-down workstations and shared machines.
* **Local User Scripts & Styles**: Native `.user.js` and `.user.css` manager in Preferences (`#tab-user-content`) with `#StatusBarUserContent` active badge, Sentinel pre-install AST audit, SHA-256 hash-pinned `@require`/`@resource` caching, `GM_registerMenuCommand`, per-workspace overrides, and `inotify` live CSS hot-reloading.
* **Low-Resource Media Offload**: Offloads YouTube and web media to native `mpv` with `yt-dlp` and hardware acceleration (VA-API / VDPAU), eliminating Chromium video decoding overhead.
* **Built-In Power Tools**: Interactive TUI Mode (`F8` / `q`, experimental), local-first Markdown Notes & Reminders (`Ctrl + N`), Reader View exports (`Ctrl + Shift + E`), quickmarks, actionable history, kernel-accurate Linux Task Manager (`Ctrl + Shift + T`), persisted Notifications (`Ctrl + Shift + N`), Zero-Cloud Send to Mobile QR sharing (`Ctrl + Shift + M`), opt-in local E2EE Mobile Sync hub (LAN/VPN), and a streamlined Command Centre.

</details>

***

## Security & Release Cadence

Security, isolation, and upstream dependency freshness are foundational principles for Mise:

* **Focused, Bloat-Free Core**: The core browser architecture is stable and intentionally lean. Ongoing releases prioritise upstream Chromium and Electron security updates, privacy hardening, memory and performance optimisation, bug fixes, UX polish, and **Mise Sentinel**, rather than adding UI bloat.
* **Scheduled Release Cadence & Zero-Day Hotfixes**: Mise tracks upstream Electron and Chromium updates and security patches daily. Routine engine bumps and validated features are batched into scheduled Sunday releases (transitioning to a bi-weekly cadence in the Discovery Phase), while critical zero-day vulnerabilities bypass the schedule and deploy immediately.
* **Seamless Background Delta Updates**: Packaged builds stream differential updates in the background via `electron-updater` (AppImage `zsync`, Windows NSIS blockmaps, and macOS ZIP/Sparkle) and surface a non-intrusive `⟳ Restart to update` pill in the status bar when ready to install.
* **Engine Version Verification**: Active Mise, Electron, and Chromium runtime versions are visible directly within the Preferences overlay (`Ctrl + H`) and the Welcome view.
* **Strict Process Sandboxing**: Webviews run with `contextIsolation: true`, `nodeIntegration: false`, and Chromium sandboxing enabled, guarded by a minimal IPC whitelist, and packaged builds harden the Electron binary with build-time Electron Fuses.
* **Granular Permission Vault & Zero-Trust Isolation**: Hardware access (camera, microphone, geolocation, and clipboard) is isolated in a per-domain Permissions Vault with interactive status bar inspection and an unconditional Zero-Trust lockdown in Private Profile.
* **Zero-Trust Local File Policy & Configurable Document Viewing**: Local filesystem access is restricted to offline PDF rendering by default. An optional security toggle in Preferences allows viewing local documents (`.html`, `.htm`, `.xhtml`, `.txt`, `.svg`) with strict path sanitisation, directory confinement away from system paths (`/etc`, `/proc`, `/sys`) and credential stores, and unconditional binary blocking.
* **Local Data Ownership & Zero Password Vault Targets**: Plaintext JSON configuration, notes, and history files are stored locally under user-only permissions (`0600`). Mise deliberately excludes built-in password vaults, eliminating browser credential harvesting by infostealer malware, whilst offering an opt-in External Password Manager Bridge (`Ctrl + Shift + L`) for Bitwarden CLI (`rbw`/`bw`), KeePassXC, and custom local commands. Session cookies are encrypted via host OS keyrings.
* **Responsible Disclosure**: See the [Security Policy](SECURITY.md) for vulnerability disclosure guidelines via GitHub Security Advisories.

***

## Downloads

Pre-built standalone binaries and packages are compiled and published for Linux, macOS, and Windows with each release.

> **Latest Release**: [**v1.17.1**](https://github.com/Rakosn1cek/Mise-browser/releases/latest) • [All Releases & Release Notes](https://github.com/Rakosn1cek/Mise-browser/releases)

| Platform | Format | Architecture | Direct Download | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Arch Linux** | AUR | x86_64 | [mise-browser-bin](https://aur.archlinux.org/packages/mise-browser-bin) | Native Arch package (`yay -S mise-browser-bin`) |
| **NixOS / Nix** | Flake | x86_64, aarch64 | [flake.nix](flake.nix) | Run directly (`nix run github:Rakosn1cek/Mise-browser`) |
| **Linux** | AppImage | x64 | [Mise.Browser-1.17.1.AppImage](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.17.1/Mise.Browser-1.17.1.AppImage) | Portable executable (`chmod +x` and run) |
| **Linux** | tar.gz | x64 | [mise-browser-1.17.1.tar.gz](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.17.1/mise-browser-1.17.1.tar.gz) | Standalone tarball archive |
| **macOS** | DMG | Apple Silicon (arm64) | [Mise.Browser-1.17.1-arm64.dmg](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.17.1/Mise.Browser-1.17.1-arm64.dmg) | Drag and drop installer |
| **macOS** | ZIP | Apple Silicon (arm64) | [Mise.Browser-1.17.1-arm64-mac.zip](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.17.1/Mise.Browser-1.17.1-arm64-mac.zip) | Standalone application bundle |
| **Windows** | Setup EXE | x64 | [Mise-Browser-Setup-1.17.1.exe](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.17.1/Mise-Browser-Setup-1.17.1.exe) | NSIS desktop installer |
| **Windows** | Portable ZIP | x64 | [Mise.Browser-1.17.1-win.zip](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.17.1/Mise.Browser-1.17.1-win.zip) | Extract and run without installation |
| **Integrity** | Checksums | All | [SHA256SUMS.txt](https://github.com/Rakosn1cek/Mise-browser/releases/download/v1.17.1/SHA256SUMS.txt) | Cryptographic SHA-256 hash list |

### Arch Linux (AUR)

```bash
yay -S mise-browser-bin
# or
paru -S mise-browser-bin
```

### NixOS / Nix Flakes

```bash
# Run directly without installing
nix run github:Rakosn1cek/Mise-browser

# Install into your user profile
nix profile install github:Rakosn1cek/Mise-browser

# Enter a local development shell
nix develop
```

### Quick Run (Linux AppImage)

```bash
chmod +x Mise.Browser-1.17.1.AppImage
./Mise.Browser-1.17.1.AppImage
```

No `libfuse2` is needed. On systems without FUSE, execute the AppImage with the extract-and-run argument or unpack package contents directly.

### Verifying Package Integrity

Download `SHA256SUMS.txt` into the same folder as your downloaded package and run:

```bash
sha256sum -c SHA256SUMS.txt
```

For full installation guides and platform configurations, visit the [Installation Guide](https://misebrowser.com/guide/installation).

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

Comprehensive user guides, release archives, and configuration references are hosted at [misebrowser.com](https://misebrowser.com/):

* [Getting Started & Philosophy](https://misebrowser.com/guide/getting-started)
* [Downloads](https://misebrowser.com/downloads) & [Releases](https://misebrowser.com/releases)
* [Mouse-Free Navigation & Link Hints](https://misebrowser.com/guide/navigation)
* [Layout, Split View & Tabs](https://misebrowser.com/guide/layout-and-tabs)
* [Sidebar Settings](https://misebrowser.com/guide/sidebar-settings)
* [Address Bar & Search Aliases](https://misebrowser.com/guide/address-bar-and-search)
* [Tools, Notes & Overlays](https://misebrowser.com/guide/tools-and-overlays)
* [Workspaces & Multi-Account Containers](https://misebrowser.com/guide/workspaces-and-containers)
* [True Tab Hibernation Guide](https://misebrowser.com/guide/tab-hibernation)
* [Local User Scripts & Styles Guide](https://misebrowser.com/guide/user-scripts-and-styles)
* [Terminal Security & Mise Sentinel](https://misebrowser.com/guide/terminal-oversight)
* [Mise Sentinel Security Suite Guide](https://misebrowser.com/guide/mise-sentinel) ([Mise-Sentinel.md](Mise-Sentinel.md))
* [Keyboard Shortcuts Reference](https://misebrowser.com/reference/keybinds)
* [Configuration Files Reference](https://misebrowser.com/reference/configuration)

***

## Mise Sentinel Security Suite (Migrating from Oversight)

Mise never executes shell commands directly or automatically in the background. When terminal operations are triggered, commands are sanitised and copied cleanly to the system clipboard and an empty, unmanaged terminal emulator is spawned.

Local-first static and dynamic analysis is provided natively by **Mise Sentinel** (`main/sentinel/*`, enabled by default with zero idle overhead and a clean Preferences opt-out): it statically analyses downloads, pastes, and gist links against known attack patterns before they touch disk (local-only, zero telemetry), running inside an isolated `worker_threads` worker. See [Mise-Sentinel.md](Mise-Sentinel.md) or the [Mise Sentinel Security Suite Guide](https://misebrowser.com/guide/mise-sentinel) for complete usage instructions.

* **Migration from Oversight**: Earlier Mise releases automatically prefixed high-risk commands with `oversight` for the optional external [Oversight](https://github.com/Rakosn1cek/oversight) Rust CLI. Automatic `oversight` prefixing has been removed to avoid collisions with Mise Sentinel and allow clean clipboard staging; users who still have Oversight installed can continue to invoke `oversight ...` manually.

***

## Project Policies

* [Privacy Policy](PRIVACY.md) (Zero telemetry, container isolation, and local data ownership)
* [Security Policy](SECURITY.md) (Process sandboxing, threat model, and responsible disclosure)
* [AI Policy](AI_POLICY.md) (Human architecture governance and zero runtime AI integration)

***

## Community & Discussion

* [Contributing Guide](CONTRIBUTING.md)
* [Good First Issues](https://github.com/Rakosn1cek/Mise-browser/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)
* [Matrix Community (#mise-browser:matrix.org)](https://matrix.to/#/#mise-browser:matrix.org)
* [Discord](https://discord.gg/zR4H7PNWJu)
* [Email Developer (rakosn1cek@zohomail.eu)](mailto:rakosn1cek@zohomail.eu?subject=%5BMise%20Browser%20Feedback%5D)
* [GitHub Discussions](https://github.com/Rakosn1cek/Mise-browser/discussions)
* [Reddit (r/mise_browser)](https://www.reddit.com/r/mise_browser/)
* [Mastodon (@misebrowser@mastodon.social)](https://mastodon.social/@misebrowser)

### Support Development

Mise Browser is an independent, telemetry-free open-source project. If Mise helps your daily workflow, you can support ongoing development:

[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-1f2335?style=for-the-badge&logo=buy-me-a-coffee&logoColor=7aa2f7)](https://www.buymeacoffee.com/Rakosn1cek)

***

## Licence

This project is licensed under the terms of the GNU General Public Licence v3.0 (or any later version). See the [LICENSE](LICENSE) file for details.

### Brand & Naming Notice

In accordance with Section 7 of the GNU General Public Licence v3.0, the source code licence does not grant permission to use the names **"Mise"**, **"Mise Browser"**, **"Mise Sentinel"**, or the project logo ([logo.png](logo.png)) on modified forks or unofficial distributions. You are free to fork, modify, and redistribute the code under GPLv3, provided that modified or unofficial builds use a distinct name and branding and do not point to official Mise update or signed rule feed endpoints.

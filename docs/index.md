---
layout: home

hero:
  name: Mise Browser
  text: Keyboard-First, Isolated Web Browser
  tagline: Engineered for fanless Linux and focused workflows. True tab hibernation, side-by-side dual split view, isolated multi-account containers, and zero mouse dependency.
  image:
    src: /logo.png?v=1.10.2
    alt: Mise Browser Logo
  actions:
    - theme: brand
      text: Get Started
      link: /guide/getting-started
    - theme: alt
      text: View on GitHub
      link: https://github.com/Rakosn1cek/Mise-browser

features:
  - title: True Tab Hibernation
    details: Inactive background tabs detach entirely from memory across all workspaces. Live scroll positions and navigation history restore smoothly upon selection.
  - title: Dual-Split View
    details: Browse two pages side-by-side with customisable partition ratios. Swap panes, open links directly into split view, or toggle seamlessly via keyboard shortcuts.
  - title: Multi-Account Containers
    details: Every workspace runs inside an isolated persistent Chromium partition with custom accent colours and glyph badges. Audit stored cookie counts per workspace and purge containers on demand with zero cross-contamination.
  - title: Mouse-Free Navigation
    details: Full Vim-inspired link hints (f), quickmark speed-dial (go), status bar omnibar, and an interactive in-app Keybind Editor synced to keybinds.json.
  - title: Native Privacy Shields
    details: Built-in Ghostery request filtering, local Threat Shield (enabled by default with Standard and Strict tiers), URL Tracking Protection, zero-trust translation, DNS-over-HTTPS, WebRTC leak controls, and an interactive X.509 Site Certificate Inspector (Ctrl + Shift + K).
  - title: Mise Sentinel & Terminal Handshake
    details: Air-gapped clipboard command staging paired with opt-in Mise Sentinel, a local-only static analyser for downloads, pastes, and gist links with zero telemetry, replacing external Oversight prefixing.
  - title: User Scripts & Styles Engine
    details: Native injection of local .user.js and .user.css files without extension overhead. Automatic file watching and live hot-reloading keep workflows fluid.
  - title: Notes, Reminders & Tools
    details: Local-first Markdown Notes & Reminders manager (Ctrl + N) with selection clipping (Ctrl + Shift + C), actionable history overlay (Ctrl + Shift + H), and structured bookmarks built right into the interface.
  - title: Distro-Agnostic & Zero Telemetry
    details: Distro-agnostic AppImage, Deb, RPM, and Arch packaging. Zero telemetry, zero usage tracking, and anonymous GitHub release notifications for effortless updates.
---

![Mise Browser Dual-Split View](/screenshots/split-view.webp)

## Why Mise Browser?

Most modern web browsers consume gigabytes of memory, leak telemetry continuously, and expect a pointing device for every interaction. Named after the Czech word for *"mission"* (pronounced *mee-seh*), **Mise** takes a fundamentally different path: it treats web navigation as an intentional, keyboard-centric, distraction-free environment designed to respect both your hardware and your privacy.

::: tip ARCHITECTURAL PILLARS
* **Memory Conservation:** Idle tabs detach from DOM memory. Twenty tabs take the RAM footprint of two.
* **Complete Isolation:** Separate workspace containers keep cookies, caches, and logins entirely segregated.
* **Crash Resilience:** Atomic file writes, rolling backup journals, and safe startup hibernation prevent data loss and crash loops.
* **Transparent Storage:** Configuration, notes, history, and keybinds live in human-readable files under `~/.config/mise-browser/`.
* **Zero Cloud Dependence:** No remote telemetry, no forced account sync, and zero phone-home profiling.
:::

---

## Fast-Track Navigation

Keep your hands on the home row. Every major workflow is reachable via concise, mnemonic keybindings:

| Shortcut | Command | Action |
| :--- | :--- | :--- |
| `Ctrl + T` / `t` | New Tab | Open the offline Zen Bento New Tab Deck |
| `f` | Link Hints | Highlight all clickable page links with two-letter tags |
| `/` | Find in Page | Search page text with match counter and Vim n/N navigation |
| `Ctrl + Shift + S` | Dual Split | Toggle side-by-side split screen view |
| `Ctrl + \` | Swap Panes | Swap active page and split page positions |
| `1` to `9` (sidebar) | Tab Jump | Jump directly to numbered tabs in the active workspace |
| `Ctrl + Shift + W` | Workspace Dashboard | Visualise, transfer tabs, and manage isolated containers |
| `Ctrl + Shift + T` | Task Manager | Inspect live per-tab CPU and PSS/RSS/USS memory usage |
| `Ctrl + Shift + K` | Certificate Inspector | Inspect X.509 site certificate chain and live TLS state |
| `Ctrl + Shift + N` | Notifications | Open persisted Notifications & Activity overlay |
| `Ctrl + L` / `o` | Omnibar | Focus status bar address bar with search engine aliases |
| `Ctrl + Shift + H` | History Overlay | Search, reopen, delete, or purge visited history records |
| `Ctrl + N` | Notes & Reminders | Open local-first Markdown Notes & Reminders manager |
| `Ctrl + Shift + P` | Private Window | Open zero-trace volatile browsing container |
| `Ctrl + H` / `?` | Preferences | Adjust hardware flags, sleep timeouts, and site shields |

---

## Quick Start on Linux

### Arch Linux (AUR)

Install directly via your preferred AUR helper:

```bash
yay -S mise-browser-bin
# or
paru -S mise-browser-bin
```

### Standalone AppImage

Download the self-contained Linux AppImage from GitHub Releases and run directly on any distribution:

```bash
# Make executable and launch
chmod +x Mise-*.AppImage
./Mise-*.AppImage
```

You can also compile directly from source:

```bash
# Clone and run from source
git clone https://github.com/Rakosn1cek/Mise-browser.git
cd Mise-browser
npm install
npm start
```

---

## Built with Modern Open-Source Foundations

Mise combines the battle-tested rendering speed of Chromium and Electron with custom modular subsystems written in vanilla JavaScript:

* **Ghostery Network Engine:** Local request filtering without third-party extension overhead.
* **safeStorage Encryption:** Linux `libsecret`, macOS Keychain, and Windows DPAPI hardware-backed encryption for persistent cookies.
* **inotify Live Reloading:** Instant injection and live reloading of local `.user.js` and `.user.css` user customisations.
* **Atomic Session Recovery:** Atomic POSIX file swaps and rolling backup journals protect session state against sudden kernel panics or power outages.
* **Debounced Persistence:** Asynchronous disk flushing to prevent main-process stutter on single-page web applications.

---

## Community & Fediverse

* [Matrix Community (#mise-browser:matrix.org)](https://matrix.to/#/#mise-browser:matrix.org)
* [Discord Community](https://discord.gg/zR4H7PNWJu)
* [Email Developer (rakosn1cek@zohomail.eu)](mailto:rakosn1cek@zohomail.eu?subject=%5BMise%20Browser%20Feedback%5D)
* [GitHub Discussions & Source](https://github.com/Rakosn1cek/Mise-browser)
* [Reddit (r/mise_browser)](https://www.reddit.com/r/mise_browser/)
* <a rel="me" href="https://mastodon.social/@misebrowser">Mastodon (@misebrowser@mastodon.social)</a>

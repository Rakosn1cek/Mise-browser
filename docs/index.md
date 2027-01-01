---
layout: home

hero:
  name: Mise Browser
  text: Keyboard-First. Isolated. Zero Bloat.
  tagline: Built for developers, Linux power users, and privacy minimalists who want Vim-grade control, strict container isolation, true tab hibernation, and local-only threat analysis without AI sidebars, cloud lock-in, or telemetry.
  image:
    src: /logo.png?v=1.17.1
    alt: Mise Browser Logo
  actions:
    - theme: brand
      text: Download Mise
      link: /downloads
    - theme: alt
      text: Explore Mise Sentinel
      link: /guide/mise-sentinel
    - theme: alt
      text: Get Started
      link: /guide/getting-started

features:
  - title: Mise Sentinel Security Suite
    details: Local-first static and dynamic payload analyser (enabled by default, toggleable in Preferences) with workspace security postures, macOS and Windows dissectors, DevShield, live form-skimmer guard, local CDR sanitiser, and Quarantine Vault.
  - title: Multi-Account Containers
    details: Every workspace runs inside an isolated persistent Chromium partition with custom accent colours and glyph badges. Audit stored cookie counts and purge containers on demand with zero cross-contamination.
  - title: True Tab Hibernation
    details: Idle background tabs detach entirely from DOM memory across all workspaces, terminating idle renderer processes whilst restoring live scroll positions and navigation history on demand.
  - title: Keyboard-First & Modal Control
    details: Full Vim NORMAL mode, ergonomic Link Hints (f), Glance tab peeks (gh), #TabList direct jumping (1 to 9), status bar omnibar, and an interactive Keybind Editor synced to keybinds.json.
  - title: Dual-Split View & Built-in Tools
    details: Side-by-side or stacked split panes, native Reader View, local-first Markdown Notes & Reminders (Ctrl + N), actionable History, and a live Task Manager with zero extension bloat.
  - title: Native Privacy Shields & Zero Telemetry
    details: Built-in Ghostery request filtering, Cookie Banner Blocking, local Threat Shield, URL Tracking Protection, opt-in YouTube ad mitigation and SponsorBlock, DNS-over-HTTPS, WebRTC leak controls, X.509 Site Certificate Inspector (Ctrl + Shift + K), and zero cloud sync.
---

<div class="sentinel-spotlight">
  <div class="sentinel-spotlight-copy">
    <span class="spotlight-badge">SECURITY SUITE</span>
    <h2>Mise Sentinel: Local-Only Threat Analysis</h2>
    <p>Modern attacks target the human and the shell, not just the browser sandbox. <strong>Mise Sentinel</strong> inspects downloads, pasted shell snippets, package manifests (<code>package.json</code>, <code>requirements.txt</code>, <code>Cargo.toml</code>), and remote raw scripts inside an isolated worker thread with zero telemetry and zero idle cost when disabled.</p>
    <ul>
      <li><strong>Workspace Security Postures &amp; Cross-Platform Dissectors</strong>: Bind <code>Standard</code>, <code>Hardened / Banking</code>, <code>Research / Triage</code>, or <code>Engineering / Supply-Chain</code> postures per workspace, inspect macOS/Windows lures and AUR <code>PKGBUILD</code>s, and verify GitHub/GitLab <code>SHA256SUMS</code>.</li>
      <li><strong>ClickFix, Live Form-Skimmer &amp; UserScript Guard</strong>: Intercepts silent clipboard hijacking, lookalike domains, deceptive overlays, Magecart form skimmers, and risky UserScripts locally.</li>
      <li><strong>AST Sandbox, Local CDR Sanitiser &amp; Audit Receipts</strong>: Evaluates obfuscated snippets inside a zero-execution bounded ESTree AST sandbox (zero <code>node:vm</code>), strips active payloads from images/SVG/PDFs locally, and exports PII-scrubbed receipts.</li>
    </ul>
    <div class="dl-actions">
      <a class="dl-btn dl-btn-primary" href="/guide/mise-sentinel">Read the Sentinel Guide</a>
      <a class="dl-btn" href="/releases">See v1.18.0 Release Notes</a>
    </div>
  </div>
  <div class="sentinel-spotlight-media">
    <img src="/screenshots/sentinel-console.webp" alt="Mise Sentinel Security Console" />
  </div>
</div>

***

![Mise Browser Dual-Split View](/screenshots/split-view.webp)

## Why Mise Browser?

Most modern browsers consume gigabytes of RAM, phone home with continuous telemetry, and chase vertical-tab trends with AI sidebars and forced accounts. Named after the Czech word for *"mission"* (pronounced *mee-seh*), **Mise** is built primarily for developers, Linux and tiling window manager users, and privacy minimalists who want an intentional, keyboard-centric, isolated browser across **Linux**, **Windows**, and **macOS** (whilst remaining welcoming to anyone who simply wants a faster, calmer browser).

::: info WHAT MISE IS NOT
* **Not an Arc clone**: Mise is built around Vim-grade keyboard navigation, tiling workflows, and minimal chrome rather than aesthetic sidebar gimmicks.
* **No telemetry or cloud lock-in**: Zero analytics, zero background account sync, and plain-text local config files under `~/.config/mise-browser/`.
* **No AI sidebars or extension bloat**: Core privacy shields, tab hibernation, notes, and local threat analysis are built in without heavy runtime overhead.
* **No built-in password vault**: Deliberately excluded to eliminate browser credential harvesting targets; pair Mise with KeePassXC, Bitwarden CLI, or `pass` via the opt-in External Password Manager Bridge (`Ctrl + Shift + L`).
:::

::: tip ARCHITECTURAL PILLARS
* **Memory Conservation:** Idle tabs detach from DOM memory. Twenty tabs take the RAM footprint of two.
* **Complete Isolation:** Separate workspace containers keep cookies, caches, and logins entirely segregated.
* **Crash Resilience:** Atomic file writes, rolling backup journals, and safe startup hibernation prevent data loss and crash loops.
* **Transparent Storage:** Configuration, notes, history, and keybinds live in human-readable files under `~/.config/mise-browser/`.
* **Zero Cloud Dependence:** No remote telemetry, no forced account sync, and zero phone-home profiling.
* **Intentional Scope:** The core browser feature set is complete; ongoing releases focus on upstream security patches, privacy hardening, performance optimisation, and Mise Sentinel.
:::

***

## Fast-Track Navigation

Keep your hands on the home row. Every major workflow is reachable via concise, mnemonic keybindings:

| Shortcut | Command | Action |
| :--- | :--- | :--- |
| `Ctrl + T` / `t` | New Tab | Open the offline Zen Bento New Tab Deck |
| `f` | Link Hints | Highlight all clickable page links with two-letter tags |
| `/` | Find in Page | Search page text with match counter and Vim n/N navigation |
| `Ctrl + Shift + S` | Dual Split | Toggle side-by-side split screen view |
| `Ctrl + \` | Swap Panes | Swap active page and split page positions |
| `Ctrl + Shift + R` / `u` | Restore Tab | Reopen the most recently closed tab in the active workspace |
| `F2` | Rename Tab | Set a custom inline label on the active sidebar tab |
| `F8` / `q` | TUI Mode (Experimental) | Toggle calm monospace view with autoplay guard and site recipes |
| `Ctrl + Shift + Z` / `z` | Zen Mode | Hide or show the sidebar completely for distraction-free browsing |
| `s` then `1` to `9` | Tab Jump | Focus `#TabList` and jump directly to numbered tabs |
| `Ctrl + Tab` | Focus Nav Bar | Focus sidebar navigation buttons without showing tab badges |
| `Ctrl + Shift + W` | Workspace Dashboard | Visualise, transfer tabs, and manage isolated containers |
| `Ctrl + Shift + T` | Task Manager | Inspect live per-tab CPU and PSS/RSS/USS memory usage |
| `Ctrl + Shift + K` | Certificate Inspector | Inspect X.509 site certificate chain and live TLS state |
| `Ctrl + Shift + L` | Password Bridge | Trigger opt-in external password manager autofill (Bitwarden CLI, KeePassXC, custom) |
| `Ctrl + Shift + N` | Notifications | Open persisted Notifications & Activity overlay |
| `Ctrl + L` / `o` | Omnibar | Focus status bar address bar with search engine aliases |
| `Ctrl + Shift + H` | History Overlay | Search, reopen, delete, or purge visited history records |
| `Ctrl + N` | Notes & Reminders | Open local-first Markdown Notes & Reminders manager |
| `Ctrl + Shift + P` | Private Window | Open zero-trace volatile browsing container |
| `Ctrl + H` / `?` | Preferences | Adjust hardware flags, sleep timeouts, Sentinel, and site shields |

***

## Cross-Platform Downloads

Mise Browser publishes pre-built standalone packages for **Linux** (AppImage, Tarball, Arch AUR, NixOS Flake), **Windows** (NSIS Setup `.exe` & Portable ZIP), and **macOS** (Apple Silicon & Intel DMG/ZIP).

<div class="dl-actions" style="margin: 16px 0 20px 0;">
  <a class="dl-btn dl-btn-primary" href="/downloads">Go to Downloads Page</a>
  <a class="dl-btn" href="/guide/installation">Installation &amp; Setup Guide</a>
</div>

For Arch Linux users via AUR:

```bash
yay -S mise-browser-bin
# or
paru -S mise-browser-bin
```

***

## Built with Modern Open-Source Foundations

Mise combines the rendering speed of Chromium and Electron with custom modular subsystems written in vanilla JavaScript:

* **Ghostery Network Engine:** Local request filtering without third-party extension overhead.
* **safeStorage Encryption:** Linux `libsecret`, macOS Keychain, and Windows DPAPI hardware-backed encryption for persistent cookies.
* **inotify Live Reloading:** Instant injection and live reloading of local `.user.js` and `.user.css` user customisations.
* **Atomic Session Recovery:** Atomic POSIX file swaps and rolling backup journals protect session state against sudden power loss.
* **Debounced Persistence:** Asynchronous disk flushing to prevent main-process stutter on single-page web applications.

***

## Community & Social

* [X.com (@MiseBrowser)](https://x.com/MiseBrowser)
* [Mastodon (@misebrowser@mastodon.social)](https://mastodon.social/@misebrowser)
* [Reddit (r/mise_browser)](https://www.reddit.com/r/mise_browser/)
* [Matrix Community (#mise-browser:matrix.org)](https://matrix.to/#/#mise-browser:matrix.org)
* [Discord Community](https://discord.gg/zR4H7PNWJu)
* [GitHub Discussions & Source](https://github.com/Rakosn1cek/Mise-browser)
* [Email Developer (rakosn1cek@zohomail.eu)](mailto:rakosn1cek@zohomail.eu?subject=%5BMise%20Browser%20Feedback%5D)

***

<div class="support-card">
  <div class="support-card-copy">
    <h3>Support Independent Development</h3>
    <p>Mise Browser is an independent, telemetry-free open-source project. If Mise improves your daily workflow, you can support ongoing development.</p>
  </div>
  <a class="support-btn" href="https://www.buymeacoffee.com/Rakosn1cek" target="_blank" rel="noopener noreferrer">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M18 8h1a4 4 0 0 1 0 8h-1"></path>
      <path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"></path>
      <line x1="6" y1="1" x2="6" y2="4"></line>
      <line x1="10" y1="1" x2="10" y2="4"></line>
      <line x1="14" y1="1" x2="14" y2="4"></line>
    </svg>
    <span>Buy Me a Coffee</span>
  </a>
</div>

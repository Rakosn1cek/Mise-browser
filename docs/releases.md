# Releases

This page tracks a rolling window of the **five latest major and minor releases** of Mise Browser. Whenever a new major or minor release is published, the oldest entry is retired and the new release is added at the top.

For full changelogs, patch releases, checksums, and binary artefacts, visit the [GitHub Releases archive](https://github.com/Rakosn1cek/Mise-browser/releases).

***

## v1.18.0 (2027-01-01)

* **External Password Manager Bridge**: Added an opt-in local credential autofill bridge (`Ctrl + Shift + L`) for Bitwarden CLI (`rbw`/`bw`), KeePassXC, and custom local commands with origin matching and zero stored passwords in Mise.
* **Opt-In SponsorBlock & Dedicated Cookie Banner Blocking**: Added hash-prefix YouTube SponsorBlock segment skipping (`sponsorblock_enabled`, `sponsorblock_categories`, off by default) and a dedicated **Cookie Banner Blocking** toggle (`filter_lists.cookie_banners`).
* **Mise Sentinel UserStyle Auditing & AUR Intelligence**: Added static UserStyle auditing (`SENTINEL-CSS-001` to `CSS-005`), an installed item inspect view, live AUR page scanning, and AUR package intelligence (out-of-date, orphaned, and recent adoption warnings).
* **Glance & Split View Polish**: Scaled floating Glance previews proportionally on window resize (fixing Hyprland and tiling WM resize clipping), deferred webview focus on Glance tab promotion until `dom-ready`, and fixed Split View sidebar focus, pane focus transfer, tab removal, and Vim keys on exit.
* **Security & Dependency Updates**: Updated `@ghostery/adblocker-electron` to `^2.20.7`, `js-yaml` to `4.3.3` (`GHSA-2xrw-5p2q-h55j`), and `minimatch` override to `^11.0.25`; made the macOS arm64 release job non-blocking after publish.

[Full release notes for v1.18.0 on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases/tag/v1.18.0)

***

## v1.17.0 (2026-12-28)

* **Native User Scripts & Styles Manager**: Added a dedicated **Preferences -> User Scripts & Styles** tab (`#tab-user-content`), `#StatusBarUserContent` active badge, `.user.js`/`.user.css` download and navigation interception with **Mise Sentinel** AST pre-flight auditing, local SHA-256 hash-pinned `@require` and `@resource` caching, `@run-at document-start` injection, `GM_registerMenuCommand` Command Palette integration, per-workspace overrides (`Private` mode styles-only), and manual `@updateURL` diff checks.
* **Per-Partition Proxy & PAC Routing**: Added zero-dependency per-partition `session.setProxy()` and `session.resolveProxy()` support (`system`, `direct`, `fixed_servers`, `pac_script`, and `inherit`) with deterministic `pac_rules` compilation, credential and path-traversal guards, automatic `disable_non_proxied_udp` WebRTC hardening on proxied sessions, and live URL resolution testing.
* **Customisable Vim NORMAL Mode Keybinds & Opt-In Local Mobile Sync**: Added an interactive **Preferences -> Keybinds -> Vim NORMAL Mode** editor for all 31 actions with prefix-collision detection and live IPC broadcast, alongside an opt-in local LAN/VPN end-to-end encrypted Mobile Sync hub (`X25519 + HKDF-SHA256 + AES-256-GCM`) with QR pairing, unconditional `Private` exclusion, Preferences Lock, and System Policy support.
* **Opt-In YouTube In-Browser Ad Mitigation & SPA MPV Badge Fix**: Added an opt-in **YouTube In-Browser Ad Mitigation** toggle (`youtube_ad_mitigation`, off by default) that prunes ad metadata from `ytInitialPlayerResponse`, `/youtubei/v1/player`, `/youtubei/v1/ad_break`, and `/youtubei/v1/get_watch` responses with a scoped `#movie_player` fallback and `Trusted Sites` exemption, an optional **uBO Quick Fixes** filter subscription (`filter_lists.quick_fixes`), and immediate `#StatusBarMediaOffload` (MPV) status bar refresh on SPA video navigations.
* **Command Palette Consolidation & Feature-Complete Core**: Pruned 39 low-frequency Preferences toggles, static links, and redundant sub-actions from the Command Palette (100 to 61 static commands), aligned Windows NSIS updater filenames and blockmap uploads with download status feedback, added instant tab-wake loading bar polish, and marked the core browser feature set complete (focusing ongoing releases on security, privacy, performance, stability, and Mise Sentinel).
* **Electron Fuses Binary Hardening**: Added an `afterPack` Electron Fuses hook (`scripts/after-pack-fuses.js`) for packaged Linux, macOS, and Windows releases (`RunAsNode: false`, `EnableNodeOptionsEnvironmentVariable: false`, `EnableNodeCliInspectArguments: false`, `OnlyLoadAppFromAsar: true`).

[Full release notes for v1.17.0 on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases/tag/v1.17.0)

***

## v1.16.0 (2026-12-25)

* **Mise Sentinel v4.0 to v4.3**: Enabled `sentinel_enabled` by default with zero idle overhead and a clean Preferences opt-out, and introduced Workspace Security Postures (`Standard`, `Hardened / Banking`, `Research / Triage`, `Engineering / Supply-Chain`), the `#StatusBarSentinel` shield pill, and a 3-tier first-run protection selector. Added cross-platform macOS (`.dmg`, `.pkg`, `osascript`, Gatekeeper bypass, AMOS lures) and Windows (`.iso`, `.vhd`/`.vhdx`, deep `.lnk`, `.bat`/`.cmd` deobfuscation, VBScript/WSF, LOLBins) dissectors, **DevShield** (Arch AUR `PKGBUILD`/`.install`, GitHub/GitLab `SHA256SUMS` verification, UserScript pre-flight AST audit), **Live Form-Skimmer Guard** (`SE-013`), **Local CDR Download Sanitiser** (JPEG/PNG/WebP/SVG/PDF), **PII-Scrubbed Audit Receipts** (Markdown/JSON), modular Sentinel VitePress docs, and automated Ed25519 signed feed/triage/CVE workflows.
* **Seasonal Visuals & Zen Mode Fix**: Added optional seasonal sidebar visuals (`seasonal_theme`: `auto`, `christmas`, or `off`) with a festive logo watermark and frosted snowflakes when sidebar opacity is below 100%, and routed `Ctrl + Shift + Z` cleanly to Zen Mode without webview resize glitches.
* **Sentinel Modularisation & Hardening**: Extracted `archive` dissectors (`zipParser`, `tarParser`, `packageArchives`, `shared`), `shortcuts.js`, and modular `securityConsole` UI views; replaced script-tag regex with linear boundary scanning; and restored `arm64` macOS download links in `scripts/sync-version.js`.

[Full release notes for v1.16.0 on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases/tag/v1.16.0)

***

## v1.15.0 (2026-12-23)

* **Mise Sentinel Bounded AST Sandbox**: Replaced `node:vm` in dynamic payload inspection with a zero-execution bounded ESTree AST evaluator (`acorn`) over isolated `Map`-backed environments inside a disposable `worker_threads` worker (`50,000` AST steps, `4 MB` synthetic allocation cap, `32` call-depth limit, `32 MB` / `8 MB` V8 heap caps, and a hard `1.5 s` kill timer) with zero filesystem, `child_process`, network, or IPC access.
* **Customisable Sidebar Navigation Strips**: Added **Preferences -> Sidebar Buttons** (`sidebar_buttons` in `config.json`) with 19 configurable controls across Top and Bottom strips, mouse drag-and-drop and Arrow/Vim keyboard reordering, floating single-row overflow expansion (`+N` badge) styled to match sidebar appearance settings, empty-strip collapse, and a `36px` auto-collapse anchor.
* **Auto-Hiding Notifications Bell & Docs**: Added automatic hiding of the sidebar Notifications bell when unread count is `0` (reappearing on new unread activity), updated Sentinel threat documentation, and added the `sidebarButtons` regression test suite.

[Full release notes for v1.15.0 on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases/tag/v1.15.0)

***

## v1.14.0 (2026-12-22)

* Added user-managed **Blocked Sites** (`blocked_domains`) with a host-chrome warning modal across all workspaces, OS-level **System Policy** enforcement (`/etc/mise-browser/policies.json`), local `scryptSync` **Preferences Password Lock**, and **Threat Shield** Ed25519-signed manifests with `ETag`/`304` conditional caching and compact delta updates.
* Added **Interactive TUI Mode** (`F8` / `q`, experimental and unpolished) with a two-tier universal monospace engine, autoplay guard, and site recipes for Reddit, X, and WhatsApp (welcoming user-reported issues and improvement ideas).
* Added **NixOS / Nix Flake** support (`flake.nix`), keyless **Cosign** signing, **SLSA Build Provenance**, **SPDX SBOM** (`mise-browser-sbom.spdx.json`), outbound network egress documentation, clean unload and DOM storage flushing before tab hibernation, and dependency updates (`undici` v8, `acorn`, `adblocker`, `electron-builder`, `electron-updater`).

[Full release notes for v1.14.0 on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases/tag/v1.14.0)

***

[Browse all releases and historical changelogs on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases)

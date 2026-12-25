# Releases

This page tracks a rolling window of the **five latest major and minor releases** of Mise Browser. Whenever a new major or minor release is published, the oldest entry is retired and the new release is added at the top.

For full changelogs, patch releases, checksums, and binary artefacts, visit the [GitHub Releases archive](https://github.com/Rakosn1cek/Mise-browser/releases).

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

## v1.13.0 (2026-12-19)

* Added moveable address bar placement (**Bottom (Status Bar)**, **Top**, or **Sidebar**), drag-to-resize sidebar (`180px` to `420px`) with compact pinned tab rows, and full Zen Mode (`z`) with smooth sidebar and Zen transitions.
* Added inline active tab renaming (`F2` / `R` in `#TabList`, persisted in `session.json` and kept in-memory in Private), in-memory restore last closed tab (`Ctrl + Shift + R` / `u`), and decoupled overlay/sidebar theming with an inline HSV colour picker, independent backdrop blur toggles, and transparent frameless window mode.
* Improved **Link Hints** (`f`) with ancestor-aware occlusion filtering, ARIA `treeitem` / roving-`tabindex` / slotted Web Component support, and `keyup` leak suppression; updated to **Electron v45.8.2**, switched in-app community links to Discord, and published the *"Why Mise Will Not Add Horizontal Tabs"* engineering post.

[Full release notes for v1.13.0 on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases/tag/v1.13.0)

***

## v1.12.0 (2026-12-15)

* Modularised `main/systemIpc.js` across eight isolated subsystems with PDF payload bounds, guest error redaction, SSRF/SVG favicon hardening, shell-free terminal spawning, and parallel workspace cache sizing.
* Improved **Mise Sentinel** script deobfuscation plausibility, Shannon entropy checks, **Matched Evidence** kill-chain details, per-line **Decoded Layers** reporting, and JavaScript AST CodeQL hardening.
* Updated **Reader View** (`Ctrl + Shift + E`) to export distilled articles as standalone titled Markdown files under `notes/`, scoped tab jump badges strictly to `#TabList`, aligned overlays flush to the top edge, and launched the redesigned `misebrowser.com` documentation portal.

[Full release notes for v1.12.0 on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases/tag/v1.12.0)

***

[Browse all releases and historical changelogs on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases)

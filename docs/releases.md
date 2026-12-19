# Releases

This page tracks a rolling window of the **five latest major and minor releases** of Mise Browser. Whenever a new major or minor release is published, the oldest entry is retired and the new release is added at the top.

For full changelogs, patch releases, checksums, and binary artefacts, visit the [GitHub Releases archive](https://github.com/Rakosn1cek/Mise-browser/releases).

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

## v1.11.0 (2026-12-12)

* Introduced the **Mise Sentinel Security Suite**: local-only static and dynamic script analysis, Ed25519-signed rule feeds, Security Console, Quarantine Vault, Pre-Click Risk Preview, and Supply-Chain manifest checks.
* Added **Sentinel v3 Social Engineering & ClickFix Guard** (`SE-001` to `SE-012`) to intercept hidden clipboard tampering, lookalike domains, and deceptive overlays.
* Hardened **Threat Shield** and refined sidebar Preferences controls and Windows `file://` URL handling.

[Full release notes for v1.11.0 on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases/tag/v1.11.0)

***

## v1.10.0 (2026-12-06)

* Moved storage writes to asynchronous queues and deferred non-critical startup initialisation for faster cold boots.
* Optimised the `webRequest` network hot-path, adblocker worker filtering, and batched guest bootstrap IPC.
* Resolved History Overlay header layout issues and improved renderer memory cleanup.

[Full release notes for v1.10.0 on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases/tag/v1.10.0)

***

## v1.9.0 (2026-11-29)

* Added the interactive **X.509 Site Certificate Inspector** (`Ctrl + Shift + K`) with live TLS verification from the status bar.
* Improved **Task Manager** accuracy to label Chromium utility services and site-isolated subframe renderers.
* Modularised `userContent` subsystems and added Discord community integration.

[Full release notes for v1.9.0 on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases/tag/v1.9.0)

***

[Browse all releases and historical changelogs on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases)

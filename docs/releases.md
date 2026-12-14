# Releases

This page tracks a rolling window of the **five latest major and minor releases** of Mise Browser. Whenever a new major or minor release is published, the oldest entry is retired and the new release is added at the top.

For full changelogs, patch releases, checksums, and binary artefacts, visit the [GitHub Releases archive](https://github.com/Rakosn1cek/Mise-browser/releases).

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

## v1.8.0 (2026-11-22)

* Completed multi-phase security hardening across credential handling, checkout flows, storage wipes, TLS checks, PDF symlink resolution, and Private Profile boundaries.
* Added the **Keep History** privacy toggle alongside single-entry history deletion.
* Added optional **Kinetic Smooth Scrolling** under Preferences (`Performance & Engine`).

[Full release notes for v1.8.0 on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases/tag/v1.8.0)

***

## v1.7.0 (2026-11-14)

* Upgraded the underlying **Electron** runtime to `v45.3.2`.
* Fixed Linux desktop entry metadata nesting and synchronised AppStream metainfo.
* Refined release packaging and documentation assets.

[Full release notes for v1.7.0 on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases/tag/v1.7.0)

***

[Browse all releases and historical changelogs on GitHub](https://github.com/Rakosn1cek/Mise-browser/releases)

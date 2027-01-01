# Mise Sentinel Security Suite

**Mise Sentinel** is Mise Browser's local-first static and dynamic analysis module (enabled by default with a Preferences opt-out). It statically analyses downloads, scripts, packages, and links against known attack patterns before they touch disk (local-only, zero telemetry) inside an isolated `worker_threads` worker, with **zero CPU or RAM cost when disabled**.

> [!NOTE]
> **Honest Threat Model**: Mise Sentinel runs 100% locally by default and never claims a file is guaranteed "safe". Clean scans report `"No known threats or suspicious patterns detected."` Optional online checks are disabled by default and unconditionally blocked in Private Mode (`MisePrivateProfile`).

***

## 1. Enabling & Configuring Mise Sentinel

Mise Sentinel is **enabled by default** (`sentinel_enabled: true`) with a lazy worker pool that incurs **zero CPU or RAM cost when idle** (spawning only on the first scan and shutting down after 60 seconds of inactivity). You can turn it off anytime in Preferences:

1. Open Preferences (`Ctrl + H` or `?`).
2. Select the **Sentinel** tab.
3. Toggle **Mise Sentinel Security Suite** on or off.
4. Optionally enable any child capabilities or workspace postures:

| Config Key (`config.json`) | Default | Description | Private Mode Behaviour |
| :--- | :--- | :--- | :--- |
| `sentinel_enabled` | `true` | Master switch for the worker-isolated Sentinel engine and UI | Allowed (local-only) |
| `sentinel_auto_quarantine` | `false` | Automatically moves `Danger` downloads into `0o600` quarantine storage | In-memory only (zero disk writes) |
| `sentinel_os_av_enabled` | `false` | Requests a second opinion from installed ClamAV, Defender, or Gatekeeper | Allowed (local OS binary) |
| `sentinel_hash_reputation` | `false` | Opt-in SHA-256 hash-only lookup against CIRCL hashlookup / MalwareBazaar | **Unconditionally disabled** |
| `sentinel_pkg_intel` | `false` | Opt-in OSV.dev, AUR, and npm/PyPI/crates.io package existence & age checks | **Unconditionally disabled** |
| `sentinel_signed_feeds` | `false` | Opt-in Ed25519-signed community rule & hash feed updates | **Unconditionally disabled** |
| `sentinel_preclick_preview` | `false` | Opt-in 300 ms hover-intent risk preview pill on supported code hosts | **Unconditionally disabled** |
| `sentinel_social_guard` | `false` | Opt-in local-only Social Engineering & ClickFix clipboard, BitB, and lookalike domain guard | Allowed (local-only) |
| `sentinel_workspace_postures` | `{}` | Per-workspace Sentinel posture map (`standard`, `hardened`, `research`, `engineering`) | Private Mode stays local-only |
| `sentinel_status_badge` | `true` | Shows the `#StatusBarSentinel` posture and threat-counter pill in `#StatusBar` | Shown (`STD` / local-only) |
| `sentinel_onboarding_seen` | `false` | Records whether the 3-tier first-run protection selector has been shown | Shared read-only |
| `sentinel_muted_rules` | `[]` | Array of rule IDs muted by the user (toggled with `s` in the Report view) | Shared read-only |

***

## 2. Opening the Security Console

You can launch the **Mise Sentinel Security Console** in five ways:

1. **Command Palette**: Press `Ctrl + P` (or `:`) and search `Open Mise Sentinel Security Console`, `Open Mise Sentinel Quarantine Vault`, or `Scan Clipboard with Mise Sentinel`.
2. **Preferences**: Under **Sentinel -> Mise Sentinel Security Suite**, click **Open Security Console** or **Open Quarantine Vault**.
3. **Link Context Menu**: Right-click any HTTPS link on a supported code host (`github.com`, `raw.githubusercontent.com`, `gitlab.com`, `codeberg.org`, `gist.github.com`, `gist.githubusercontent.com`, `pastebin.com`) and select **Scan Link with Mise Sentinel**.
4. **Download & Alert Chips**: Click **Open Report** on any scanned download chip, **Inspect** on a clipboard alert notification, or **Inspect in Security Console** on a Pre-Click Risk Preview pill.
5. **Status Bar Shield Pill (`#StatusBarSentinel`)**: Left-click to open the Security Console, or Shift+Click / right-click to cycle the active workspace posture (`STD`, `HARD`, `TRIAGE`, `ENG`).

***

## 3. Core Workflows & Instructions

### Workspace Security Postures & Onboarding Selector
Attach one of four Sentinel security postures to any container workspace via **Preferences > Sentinel**, the Workspace Dashboard, `#StatusBarSentinel`, or `Cycle Active Workspace Sentinel Posture` in the Command Palette:
* **`Standard` (`STD`)**: Balanced local protection inheriting global Preferences.
* **`Hardened / Banking` (`HARD`)**: Forces `sentinel_social_guard` and `sentinel_auto_quarantine` with zero outbound Sentinel lookups.
* **`Research / Triage` (`TRIAGE`)**: Forces `sentinel_social_guard` and `sentinel_preclick_preview` whilst keeping downloads unmoved for manual triage.
* **`Engineering / Supply-Chain` (`ENG`)**: Prioritises package manifest auditing and code-host Pre-Click Risk Previews.

Private Mode (`MisePrivateProfile`) always enforces local-only operation (no network lookups, no disk quarantine writes) regardless of posture. Use `Configure Mise Sentinel Protection Level` in the Command Palette to open the 3-tier selector (`Minimal / Off`, `Balanced Guard`, `Full Sentinel`) anytime.

### A. Scanning Pasted Scripts & Remote URLs
1. Open the Security Console to the **Scanner** tab.
2. To scan a remote script or manifest, paste an HTTPS link from GitHub, GitLab, Codeberg, Gist, or Pastebin into **Remote Script URL** and click **Scan URL** (or press `Enter`). Blob URLs are automatically rewritten to raw endpoints with SSRF guards and a 2 MiB cap.
3. To scan a local snippet, paste the text into **Paste Script or Payload**, optionally set **Filename Hint** (e.g. `install.sh`, `package.json`, `requirements.txt`, `Cargo.toml`, `loader.py`), and click **Scan Script** (or press `Ctrl + Enter`).

### B. Pre-Click Risk Preview (Shift Detection Left)
When **Pre-Click Risk Preview on Hover** (`sentinel_preclick_preview`) is enabled:
1. Hover your pointer over a raw, blob, or paste link on `github.com`, `raw.githubusercontent.com`, `gitlab.com`, `codeberg.org`, `gist.github.com`, `gist.githubusercontent.com`, or `pastebin.com` for **300 ms**.
2. Casual pass-throughs under 300 ms, scrolling, pressing `Escape`, or navigating immediately cancel the preview with zero network requests.
3. Sentinel fetches at most **256 KiB** (enforcing 6 requests/minute per host, 1 in-flight request at a time, and a 10-minute in-memory LRU cache) and renders a floating risk pill in the trusted host chrome showing:
   * Severity badge (`Clean`, `Notice`, `Suspicious`, or `Danger`).
   * Triggered rule IDs (such as `SH-001`, `SH-008`, `SC-001`).
   * A 1-line Attack Narrative summary.
   * A one-click **Inspect in Security Console** button.

### C. Reading the Explainable Attack-Narrative View
In the **Report** tab, Sentinel presents:
* **Verdict Banner**: Overall verdict (`CLEAN`, `CAUTION`, `DANGER`) and risk score (`0` to `100`).
* **Attack Narrative Card**: Groups active findings into up to 5 plain-English stages:
  1. `Staging or Obfuscation`
  2. `Remote Fetch`
  3. `Permission Change or Execution`
  4. `Persistence or Credential Access`
  5. `Anti-Forensics or Exfiltration`
* **Clickable Evidence Badges**: Click any rule badge (for example `SH-008 L3`) on a narrative step to jump directly to and highlight that finding in the list. Kill-chain findings also list concrete contributing rule IDs, line numbers, and matched script lines under **Matched Evidence**.
* **Decoded Layers Story**: Lists each unwrapped obfuscation layer on its own line with its encoding method, source line, byte size, and plain-English summary (indenting nested `->` layers only when one payload decodes inside another). Toggle **Decoded Layers (`l`)** to inspect the decoded text.

#### Report Keyboard Shortcuts
| Key | Action |
| :--- | :--- |
| `j` / `ArrowDown` | Select next finding |
| `k` / `ArrowUp` | Select previous finding |
| `s` | Mute or unmute (suppress) the selected rule ID |
| `l` | Toggle the **Decoded Layers** panel |
| `q` / `Escape` | Close the Security Console |

### D. Supply-Chain & Package-Install Defence
Sentinel automatically inspects package manifests whether pasted into the Scanner, previewed on hover, or smuggled inside an archive:
* **`package.json`**: Audits `preinstall`, `install`, `postinstall`, `prepare`, `preuninstall`, `prepublish`, and `prepublishOnly` hooks through the Shell AST scanner (`SC-001`, `SC-002`, `SC-004`), flags remote URL/VCS/local dependencies (`SC-003`) and `overrides`/`resolutions` URLs (`SC-004`).
* **`requirements.txt`**: Flags direct URLs and VCS links (`SC-005`), editable/local filesystem paths (`SC-006`), and custom package index overrides such as `--extra-index-url` or `--trusted-host` (`SC-007`).
* **`Cargo.toml`**: Flags external `git` and non-workspace `path` dependencies (`SC-008`) and custom `build.rs` build script overrides (`SC-009`).
* **Local Typosquatting Detector**: Uses Damerau-Levenshtein edit distance (1 to 2) and confusable-character normalisation against bundled top-package catalogues for npm, PyPI, and crates.io (`SC-010`).
* **Archive `node_modules/` Smuggling**: Inspects ZIP, TAR, and TGZ containers for bundled `node_modules/` directories (`ARC-004`), nested `package.json` lifecycle hooks, and embedded native binaries or install scripts (`ARC-005`).
* **Opt-In Registry Intelligence (`sentinel_pkg_intel`)**: When explicitly enabled (and never in Private Mode), checks `registry.npmjs.org`, `pypi.org`, and `crates.io` to flag non-existent ("hallucinated") packages (`SC-011`) or newly published packages under 7 days old (`SC-012`).

### E. Sandboxed Dynamic Inspection (AST Sandbox)
Static AST rules can be evaded by runtime-concatenated strings (such as `'fe' + 'tch'`). To inspect a suspicious script dynamically without executing untrusted code in V8:
1. Paste or load the script in the **Scanner** tab and click **Inspect Dynamically (AST Sandbox)**.
2. Sentinel spawns an ephemeral `worker_threads` worker running a zero-execution bounded ESTree AST evaluator (`acorn`) over isolated `Map`-backed environments, with zero `node:vm` usage and zero V8 execution of untrusted code. Deterministic interpreter caps (`50,000` AST steps, `4 MB` synthetic allocation cap, `32` call-depth limit) sit inside `32 MB` / `8 MB` worker V8 heap limits and a hard **1.5 s** wall-clock kill timer (`worker.terminate()`).
3. The AST sandbox has zero filesystem, `child_process`, network, or Electron IPC access, and covers common JavaScript obfuscation and loader patterns rather than full ES runtime emulation. Instrumented stubs record:
   * `SENTINEL-DYN-001`: Runtime `eval`, `Function`, or string timer assembly.
   * `SENTINEL-DYN-002`: Attempted outbound `fetch`, `XMLHttpRequest`, `WebSocket`, or `navigator.sendBeacon` URLs.
   * `SENTINEL-DYN-003`: Runtime DOM/script injection (`document.write`, `createElement('script')`), Blob synthesis, or ActiveX/WScript calls.
   * `SENTINEL-DYN-004`: Runtime `WebAssembly` compilation or instantiation.
4. Extracted runtime strings and URLs are fed back into static scanning and correlated into the Attack Narrative.

### F. Active Quarantine Vault
1. Downloads flagged as `Danger` with **Auto-Quarantine** enabled are atomically moved to `~/.config/mise-browser/quarantine/` with `0o700`/`0o600` permissions and executable bits stripped.
2. In **Private Mode** (`MisePrivateProfile`), quarantine stays strictly in memory with zero disk writes.
3. Open the **Quarantine Vault** tab to **Inspect Report**, **Restore to Downloads** (with explicit confirmation), **Sanitise Clean Copy**, or **Delete Permanently**.
4. Attempting to open a `Danger` download from the download shelf requires explicit confirmation via **Open Anyway**.
5. **Local CDR Download Sanitiser (`main/sentinel/cdr/sanitiser.js`)**: Zero-dependency local sanitisation for JPEG, PNG, WebP, SVG, and PDF files (triggered via **Sanitise Copy** on download chips or **Sanitise Clean Copy** in the Quarantine Vault) writes an atomic `0o600` `.clean.<ext>` copy without modifying the original file.
6. **Exportable Audit Receipts (`main/sentinel/receipts.js`)**: Use **Copy Receipt (MD)** or **Export Receipt (JSON)** in the **Report** tab to export a PII-scrubbed incident summary (`mise-sentinel-audit-receipt-v1`) with raw `decodedLayers` bodies excluded and Private Mode context masked.

### G. Community Rule Intelligence Network (Feed Audit & Candidate Export)
1. Open the **Feed Audit** tab in the Security Console to inspect every locally installed signed community rule alongside its full provenance metadata (`id`, `author`, `createdAt`, `description`, `category`, `falsePositiveNotes`, `testVectors`, and `signature`).
2. Signed feed updates require a valid Ed25519 signature, monotonically increasing version (anti-rollback), valid rule provenance on every rule, and are blocked in Private Mode.
3. To share a new pattern manually, fill in the **Submit Rule Candidate** form and click **Preview Scrubbed Candidate**:
   * Local usernames, home directory paths (`/home/...`, `/Users/...`, `C:\Users\...`), email addresses, SSH private/public keys, Bearer tokens, and API keys are automatically redacted locally.
   * Inspect the scrubbed JSON preview, then click **Copy Scrubbed JSON** or **Open Pre-Filled GitHub Issue**. (Disabled in Private Mode.)

### H. Social Engineering & ClickFix Guard (Sentinel v3, 100% Local)
Enable **Social Engineering & ClickFix Clipboard Guard** (`sentinel_social_guard`) in **Preferences > Sentinel** for zero-telemetry, local-only protection against human manipulation:
* **ClickFix & Clipboard Poisoning Guard (`SENTINEL-SE-001` to `SE-003`)**: Monitors untrusted page clipboard writes (`navigator.clipboard.writeText` and `execCommand('copy')`) and inspects command-like payloads through the Shell AST scanner. Download cradles and obfuscated commands are **auto-cleared** from the clipboard immediately, surfacing a host-chrome coaching card with **Leave Safely** and an explicit single-use **Copy Anyway** override.
* **Local Credential & Lookalike Domain Guard (`SENTINEL-SE-004` to `SE-008`)**: Evaluates password, OTP, and payment inputs on focus/submit against Punycode/IDN homoglyphs, brand and bookmark lookalikes, cross-origin form actions, raw-IP/free-hosting schemes, and unvisited origins (skipped in Private Mode).
* **Browser-in-the-Browser (BitB) & Scareware Trap Detector (`SENTINEL-SE-009` to `SE-011`)**: Event-driven detection of fake OAuth overlays, fullscreen dialog/notification scareware bursts, and deceptive browser update lures, offering a one-click **Exit Fullscreen & Close Tab** escape action.
* **Download Synergy & Narrative (`SENTINEL-SE-012`)**: Correlates downloads from flagged social-engineering origins or disguised double-extension filenames into the Attack Narrative.
* **Live Form-Skimmer Heuristic (`SENTINEL-SE-013`)**: Flags cross-origin `POST`, `PUT`, `PATCH`, `sendBeacon`, or sensitive `GET` dispatches sent within `2,500 ms` of password or payment-card input, with zero guest DOM mutation and zero telemetry.

***

## 4. Detection Rule Families

| Prefix | Domain | Examples |
| :--- | :--- | :--- |
| `SENTINEL-SH-001`..`023` | Shell AST | Piped `curl \| sh`, reverse shells, persistence in `~/.bashrc`, credential access, DNS exfiltration |
| `SENTINEL-JS-001`..`007` | JavaScript AST | Obfuscated `eval`/`Function`, dynamic timers, clipboard theft |
| `SENTINEL-PS-001`..`006` | PowerShell AST | `-EncodedCommand`, hidden windows, Defender tampering, `certutil` LOLBin, Run-key persistence |
| `SENTINEL-PY-001`..`004` | Python AST | Base64 `exec`, dynamic network fetch-and-exec |
| `SENTINEL-DOC-*` | Document Dissectors | HTML smuggling (`HTML-001`), comment payloads (`HTML-002`), HTA (`HTA-001`), SVG scripts (`SVG-001`), PDF `/JS` & `/Launch`, OLE2/OOXML macros |
| `SENTINEL-BIN-*` | Binary Dissectors | ELF/PE/Mach-O magic mismatch (`BIN-001`), `.desktop`/`.lnk` shortcuts, RTL/double-extension spoofing (`BIN-005`, `BIN-006`), polyglots (`BIN-007`) |
| `SENTINEL-ARC-*` | Archive Dissectors | Zip Slip (`ARC-001`), encrypted entries (`ARC-002`), zip bombs (`ARC-003`), scripts & `node_modules/` (`ARC-004`), nesting limits & `node_modules/` binaries/hooks (`ARC-005`) |
| `SENTINEL-SC-001`..`013` | Supply Chain & DevShield | npm lifecycle hooks, remote/VCS deps, Python index hijacks, Cargo `build.rs`, typosquatting, non-existent/new packages, GitHub/GitLab `SHA256SUMS` mismatch (`SC-013`) |
| `SENTINEL-AUR-001`..`005` | Arch Linux AUR | `PKGBUILD` function bodies (`AUR-001`), raw-IP/HTTP/shortener `source=()` (`AUR-002`), `'SKIP'` checksums (`AUR-003`), `.install` hooks (`AUR-004`), `install=` traversal (`AUR-005`), plus live AUR page scanning and out-of-date/orphaned/recent adoption intel |
| `SENTINEL-US-001`..`003` | UserScript Pre-Flight | Cookie/storage exfiltration (`US-001`), `@connect *` with `eval`/`Function` (`US-002`), wildcard `@match` remote `<script>` injection (`US-003`) |
| `SENTINEL-CSS-001`..`005` | UserStyle Pre-Flight | Attribute/font-face exfiltration (`CSS-001`), remote `@import` (`CSS-002`), legacy script/HTML injection (`CSS-003`), external `url()` beacons (`CSS-004`), high-`z-index` spoofed overlays (`CSS-005`) |
| `SENTINEL-DYN-001`..`004` | Dynamic Sandbox | Runtime `eval`/`Function`, outbound `fetch`/XHR/WS URLs, DOM/script injection, WASM instantiation |
| `SENTINEL-KC-001`..`004` | Kill-Chain Correlator | Multi-stage dropper (`KC-001`), stealth persistence (`KC-002`), covert exfiltration (`KC-003`), fetch-and-execute (`KC-004`) |
| `SENTINEL-SE-001`..`013` | Social Engineering & Skimmer Guard | ClickFix clipboard cradles (`SE-001`..`003`), lookalike/cross-origin credential forms (`SE-004`..`008`), BitB/scareware traps (`SE-009`..`011`), download lure synergy (`SE-012`), live form-skimmer (`SE-013`) |
| `SENTINEL-MAC-001`..`006` | macOS Dissectors | `.dmg` (`koly`) & `.pkg` (XAR) lures (`MAC-001`..`003`), Gatekeeper `xattr`/`spctl` bypass (`MAC-004`), `osascript` shell execution (`MAC-005`), AMOS/Keychain infostealer staging (`MAC-006`) |
| `SENTINEL-WIN-001`..`012` | Windows Dissectors & Scripts | ISO 9660 & VHD/VHDX MotW-bypass containers (`WIN-001`..`003`), deep `.lnk` UNC/hidden/icon spoofing (`WIN-004`..`006`), `.bat`/`.cmd` caret/slice deobfuscation & LOLBins (`WIN-007`..`009`), VBScript/WSF `WScript.Shell`, `XMLHTTP`/`ADODB.Stream`, `Chr()`/`StrReverse()` (`WIN-010`..`012`) |
| `SENTINEL-AV-*` | Signatures & YARA | EICAR test string, credential path signatures, LOLBin markers |

***

## 5. Architecture & Isolation Summary

* **Lazy Worker Pool** (`main/sentinel/workerPool.js`): Spawns the analysis worker only on first scan and tears it down automatically after 60 seconds of idle time.
* **Host-Only IPC** (`main/sentinel/ipc.js`, `main/ipcGuard.js`): Every `sentinel:*` IPC channel is restricted to the trusted host browser frame and rejected from guest webviews.
* **Safe UI Rendering** (`modules/overlays/securityConsole.js`, `modules/overlays/sentinelPreview.js`): All Security Console views and Pre-Click Risk Preview pills render strictly via `document.createElement` and `textContent` with zero `innerHTML`.
* **Gate G6 Isolation Boundary**: Zero files in `main/sentinel/` import `node:vm` or execute untrusted payloads via V8 `eval`/`Function`. Dynamic inspection in `main/sentinel/detonation/astEvaluator.js` walks parsed ESTree AST nodes inside a disposable `worker_threads` worker with deterministic step/allocation budgets, strict V8 heap limits, and hard wall-clock termination.

***

## 6. Licensing, Signed Feeds & Brand Notice

* **Engine vs. Signed Feed Model**: The Mise Sentinel scanning engine in this repository is licensed under GPLv3 ([LICENSE](LICENSE)). Curated threat signatures and kill-chain scoring rules are distributed separately as Ed25519-signed rule feeds bundled into official releases.
* **Brand & Naming Notice**: Consistent with Section 7 of GPLv3, the code licence does not grant permission to use the **"Mise Sentinel"** or **"Mise Browser"** names or project branding on modified forks or unofficial distributions. Forks must rebrand and use separate update and feed endpoints.
* **Rule Contributions**: External rule candidates and engine contributions are accepted under the [Contributor Licence Agreement](CLA.md).

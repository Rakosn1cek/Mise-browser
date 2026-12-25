# Mise Sentinel Security Suite

**Mise Sentinel** is Mise Browser's opt-in, local-only static analysis module. It statically analyses downloads, pastes, and gist links against known attack patterns before they touch disk (local-only, zero telemetry) inside an isolated `worker_threads` worker, with **zero CPU or RAM overhead when disabled**.

::: info HONEST THREAT MODEL
Mise Sentinel runs **100% locally by default** and never claims a file is guaranteed "safe". Clean scans report `"No known threats or suspicious patterns detected."` All optional network features are off by default and **unconditionally disabled in Private Mode** (`MisePrivateProfile`).
:::

***

## 1. Enabling & Configuring Mise Sentinel

![Mise Sentinel Preferences Settings](/screenshots/sentinel-settings.webp)

Mise Sentinel is **enabled by default** (`sentinel_enabled: true`) with a lazy worker pool that incurs **zero CPU or RAM overhead when idle** (spawning only on the first scan and shutting down after 60 seconds of inactivity). You can turn it off at any time in Preferences:

1. Open **Preferences** (`Ctrl + H` or `?`).
2. Navigate to the **Sentinel** tab.
3. Toggle **Mise Sentinel Security Suite** on or off.
4. Enable any optional sub-features or workspace postures you require:

| Setting | Config Key | Default | Private Mode Behaviour |
| :--- | :--- | :--- | :--- |
| **Mise Sentinel Security Suite** | `sentinel_enabled` | `true` | Allowed (local-only) |
| **Auto-Quarantine Danger Verdicts** | `sentinel_auto_quarantine` | `false` | In-memory only (zero disk writes) |
| **OS Antivirus Second Opinion** | `sentinel_os_av_enabled` | `false` | Allowed (ClamAV / Defender / Gatekeeper) |
| **Hash-Only Reputation** | `sentinel_hash_reputation` | `false` | **Disabled** |
| **Package Vulnerability & Registry Intel** | `sentinel_pkg_intel` | `false` | **Disabled** |
| **Signed Rule & Hash Feed Updates** | `sentinel_signed_feeds` | `false` | **Disabled** |
| **Pre-Click Risk Preview on Hover** | `sentinel_preclick_preview` | `false` | **Disabled** |
| **Social Engineering & ClickFix Guard** | `sentinel_social_guard` | `false` | Allowed (local-only) |
| **Workspace Security Postures** | `sentinel_workspace_postures` | `{}` | Private Mode always stays local-only |
| **Status Bar Shield Pill** | `sentinel_status_badge` | `true` | Shown (`STD` / local-only) |

See [Configuration Files](/reference/configuration) for full JSON schema details.

***

## 2. Opening the Security Console

![Mise Sentinel Security Console](/screenshots/sentinel-console.webp)

You can open the **Mise Sentinel Security Console** from anywhere in Mise Browser:

* **Command Palette (`Ctrl + P` or `:`)**: Search `Open Mise Sentinel Security Console`, `Open Mise Sentinel Quarantine Vault`, or `Scan Clipboard with Mise Sentinel` (dynamically shown when Sentinel is enabled).
* **Preferences**: Click **Open Security Console** or **Open Quarantine Vault** under **Sentinel**.
* **Right-Click Context Menu**: Right-click any HTTPS link on GitHub, GitLab, Codeberg, Gist, or Pastebin and choose **Scan Link with Mise Sentinel**.
* **Download & Alert Badges**: Click **Open Report** on a download chip, **Inspect** on a clipboard warning notification, or **Inspect in Security Console** on a Pre-Click Risk Preview pill.
* **Status Bar Shield Pill (`#StatusBarSentinel`)**: Left-click the shield pill in `#StatusBar` to open the Security Console, or Shift+Click / right-click to cycle the active workspace posture.

***

## 3. Step-by-Step Usage Guide

### Workspace Security Postures & Status Bar Shield Pill
Bind one of four security postures to each container workspace (`persist:workspace_<id>`) via **Preferences > Sentinel**, the Workspace Dashboard (`Ctrl + Shift + W`), Shift+Clicking `#StatusBarSentinel`, or running `Cycle Active Workspace Sentinel Posture` in the Command Palette:

* **`Standard` (`STD`)**: Balanced local Sentinel protection inheriting global Preferences.
* **`Hardened / Banking` (`HARD`)**: Forces `sentinel_social_guard` and `sentinel_auto_quarantine` whilst disabling outbound Sentinel lookups.
* **`Research / Triage` (`TRIAGE`)**: Forces `sentinel_social_guard` and `sentinel_preclick_preview` whilst keeping downloads unmoved for manual triage.
* **`Engineering / Supply-Chain` (`ENG`)**: Prioritises package manifest auditing and code-host Pre-Click Risk Previews.

In **Private Mode** (`MisePrivateProfile`), outbound network lookups (`preclickPreview`, `hashReputation`, `pkgIntel`, `signedFeeds`) and disk quarantine writes remain unconditionally disabled regardless of posture. You can also open the 3-tier selector (`Minimal / Off`, `Balanced Guard`, `Full Sentinel`) anytime via `Configure Mise Sentinel Protection Level` in the Command Palette.

### Scanning Pasted Scripts & Remote URLs
1. Open the **Scanner** tab in the Security Console.
2. **Remote URL**: Paste an HTTPS URL from `github.com`, `raw.githubusercontent.com`, `gitlab.com`, `codeberg.org`, `gist.github.com`, `gist.githubusercontent.com`, or `pastebin.com` and click **Scan URL** (or press `Enter`). Blob links are rewritten to raw endpoints with SSRF guards and a 2 MiB size cap.
3. **Local Snippet**: Paste a script or manifest into **Paste Script or Payload**, set **Filename Hint** (for example `install.sh`, `package.json`, `requirements.txt`, `Cargo.toml`, `loader.py`), and click **Scan Script** (or press `Ctrl + Enter`).

### Pre-Click Risk Preview on Hover
When **Pre-Click Risk Preview on Hover** (`sentinel_preclick_preview`) is enabled:

* Hovering over a raw, blob, or paste link on supported code hosts for **300 ms** triggers a bounded scan (`256 KiB` cap, `6` requests/minute per host, `1` in-flight request maximum, `10`-minute in-memory LRU cache).
* Casual pointer pass-throughs under 300 ms, scrolling, pressing `Escape`, or navigating cancel the check immediately with zero network traffic.
* A floating risk pill appears in the trusted host chrome showing the severity (`Clean`, `Notice`, `Suspicious`, `Danger`), triggered rule IDs, a 1-line Attack Narrative summary, and a one-click **Inspect in Security Console** button.

::: tip ZERO GUEST DOM MUTATION
The Pre-Click Risk Preview pill is driven by Electron's `update-target-url` event inside the trusted host chrome, never inside the guest page DOM, preventing hostile pages from spoofing or tampering with verdicts.
:::

### Explainable Attack-Narrative View & Decoded Layers Story

![Mise Sentinel Script Scan Report Example](/screenshots/sentinel-script-scan-example.webp)

When you open a scan report in the **Report** tab:

1. **Verdict Banner**: Displays `CLEAN`, `CAUTION`, or `DANGER` alongside the `0` to `100` risk score.
2. **Attack Narrative Card**: Translates findings into up to 5 plain-English stages (`Staging or Obfuscation`, `Remote Fetch`, `Permission Change or Execution`, `Persistence or Credential Access`, `Anti-Forensics or Exfiltration`).
3. **Evidence Badges**: Click any rule badge (for example `SH-008 L3`) in a narrative step to jump directly to and highlight that finding in the findings list. Kill-chain findings also list the concrete contributing rule IDs, line numbers, and matched script lines under **Matched Evidence**.
4. **Decoded Layers Story**: Lists each unwrapped obfuscation layer on its own line with its encoding method, source line, byte size, and plain-English summary (indenting nested `->` layers only when one payload decodes inside another). Toggle **Decoded Layers (`l`)** to inspect the decoded text.

| Key | Action in Report View |
| :--- | :--- |
| `j` / `ArrowDown` | Select next finding |
| `k` / `ArrowUp` | Select previous finding |
| `s` | Mute or unmute (suppress) the selected rule ID |
| `l` | Toggle the **Decoded Layers** panel |
| `q` / `Escape` | Close the Security Console |

### Supply-Chain & Package-Install Defence
Sentinel automatically inspects package manifests whether pasted into the Scanner, previewed on hover, or embedded inside archives:

* **`package.json`**: Audits `preinstall`, `install`, `postinstall`, `prepare`, `preuninstall`, `prepublish`, and `prepublishOnly` scripts (`SC-001`, `SC-002`, `SC-004`), flags remote URL/VCS/local dependencies (`SC-003`), and checks `overrides`/`resolutions` URLs (`SC-004`).
* **`requirements.txt`**: Flags direct URLs and VCS links (`SC-005`), editable/local paths (`SC-006`), and custom index overrides like `--extra-index-url` or `--trusted-host` (`SC-007`).
* **`Cargo.toml`**: Flags external `git` and non-workspace `path` dependencies (`SC-008`) and custom `build.rs` scripts (`SC-009`).
* **Typosquatting Detection**: Local Damerau-Levenshtein (distance 1 to 2) and confusable-character checks across bundled npm, PyPI, and crates.io catalogues (`SC-010`).
* **Archive `node_modules/` Inspection**: Detects bundled `node_modules/` directories inside ZIP, TAR, and TGZ archives (`ARC-004`), nested lifecycle hooks, and embedded native binaries or install scripts (`ARC-005`).
* **Opt-In Registry Checks**: When `sentinel_pkg_intel` is enabled (and never in Private Mode), checks `registry.npmjs.org`, `pypi.org`, and `crates.io` for non-existent packages (`SC-011`) and newly published packages under 7 days old (`SC-012`).

### Sandboxed Dynamic Inspection (AST Sandbox)
To catch runtime-assembled payloads (such as `'fe' + 'tch'`) that evade static AST rules without executing untrusted code in V8:

1. Paste the script in the **Scanner** tab and click **Inspect Dynamically (AST Sandbox)**.
2. Sentinel spawns an ephemeral `worker_threads` worker running a zero-execution bounded ESTree AST evaluator (`acorn`) over isolated `Map`-backed environments, with zero `node:vm` usage. Deterministic interpreter caps (`50,000` steps, `4 MB` allocation cap, `32` call-depth limit) sit inside `32 MB` / `8 MB` V8 heap caps and a hard **1.5 s** kill timer (`worker.terminate()`).
3. Instrumented stubs capture runtime `eval`/`Function` assembly (`DYN-001`), outbound `fetch`/`XHR`/`WebSocket` URLs (`DYN-002`), DOM/script injection (`DYN-003`), and WebAssembly instantiation (`DYN-004`), feeding extracted strings back into static scanning and kill-chain correlation.

::: warning ZERO-EXECUTION ISOLATION BOUNDARY
The AST sandbox never compiles or executes untrusted JavaScript in V8 (`node:vm` is not used) and has zero filesystem, `child_process`, network, or Electron IPC access. It covers common JS obfuscation and loader patterns rather than full ES runtime emulation; infinite loops and memory bombs are halted cleanly within deterministic step, allocation, and 1.5 s bounds.
:::

### Active Quarantine Vault
* Downloads rated `Danger` with **Auto-Quarantine** enabled are atomically moved to `~/.config/mise-browser/quarantine/` with `0o700`/`0o600` permissions and executable bits stripped.
* In Private Mode (`MisePrivateProfile`), quarantine remains strictly in memory with zero disk writes.
* Use the **Quarantine Vault** tab to **Inspect Report**, **Restore to Downloads** (with confirmation), or **Delete Permanently**.

### Community Rule Intelligence Network
* **Feed Audit Tab**: Inspect every installed signed community rule, its author, creation date, category, false-positive notes, test vectors, and Ed25519 signature. Feeds missing provenance fields or failing Ed25519 verification or anti-rollback checks are rejected.
* **Submit Rule Candidate**: Manually generate a locally PII-scrubbed JSON bundle (redacting home directory paths, usernames, emails, SSH keys, Bearer tokens, and API keys) and preview it before copying or opening a pre-filled GitHub Issue. Disabled in Private Mode.
* **Automated Signed Feed & Triage Pipeline**: Scheduled GitHub Actions workflows assemble upstream OpenSSF Malicious Packages (`OSV.dev` `MAL-*`) and Abuse.ch MalwareBazaar SHA-256 indicators alongside curated YARA rules, run `YaraEngine` compilation, `testVectors`, and benign-corpus anti-false-positive checks, monotonically increment `manifest.version`, sign with Ed25519, and publish `sentinel-feed.json` and `sentinel-feed.sig` to the rolling `sentinel-feeds` release. Community `sentinel-rule-candidate` issues are automatically triaged for PII hygiene, provenance, and benign-corpus safety.

### Social Engineering & ClickFix Guard (Sentinel v3)
Enable **Social Engineering & ClickFix Clipboard Guard** (`sentinel_social_guard`) in **Preferences > Sentinel** for 100% local, zero-telemetry protection against human-targeted deception (safe in Private Mode):
* **ClickFix Clipboard Guard (`SE-001` to `SE-003`)**: Automatically clears malicious shell or obfuscated commands silently copied by untrusted pages and shows a tamper-proof host-chrome coaching card with **Leave Safely** and a single-use **Copy Anyway** override.
* **Credential & Lookalike Domain Guard (`SE-004` to `SE-008`)**: Flags Punycode/homoglyph domains, brand or bookmark lookalikes, cross-origin credential form submissions, raw-IP/free-hosting schemes, and first-time login prompts.
* **BitB & Scareware Trap Detector (`SE-009` to `SE-011`)**: Catches fake OAuth overlays, fullscreen scareware bursts, and deceptive browser update prompts with a one-click **Exit Fullscreen & Close Tab** button.
* **Download Synergy (`SE-012`)**: Elevates downloads originating from flagged social-engineering pages or using disguised double-extension filenames.

### Cross-Platform macOS & Windows Dissectors (Sentinel v4.1)
Sentinel inspects macOS and Windows infection containers and scripts 100% locally with strict byte bounds:
* **macOS Containers & Lures (`SENTINEL-MAC-001` to `006`)**: Inspects `.dmg` (`koly` trailer) and `.pkg` (XAR TOC `preinstall`/`postinstall` scripts), flags Gatekeeper quarantine removal (`xattr -d com.apple.quarantine`, `spctl --master-disable`), extracts `osascript` / `do shell script` payloads, and catches AMOS-style hidden password prompts and Keychain staging.
* **Windows MotW-Bypass Containers & `.lnk` Auditing (`SENTINEL-WIN-001` to `006`)**: Parses ISO 9660 (`CD001`) directory trees and VHD/VHDX (`conectix`/`vhdxfile`) containers for embedded executables and double-extension lures, and audits `.lnk` shortcuts for remote UNC/WebDAV paths, hidden `ShowCommand` flags, and spoofed document/system icons.
* **Windows Script Deobfuscation (`SENTINEL-WIN-007` to `012`)**: Statically unwraps `.bat`/`.cmd` caret (`^`) and `%VAR:~start,len%` substring obfuscation, detects Windows LOLBin cradles (`mshta`, `rundll32`, `regsvr32`, `bitsadmin`, `certutil`, `msiexec`, `wmic`), and analyses VBScript/WSF `WScript.Shell`, `XMLHTTP`/`ADODB.Stream`, `Chr()`, and `StrReverse()` payloads.

***

## 4. Brand & Licensing Notice

* **Engine vs. Signed Feed Model**: The Mise Sentinel scanning engine is open-source under GPLv3, whilst curated threat signatures and kill-chain scoring rules are distributed as Ed25519-signed feeds in official builds.
* **Brand & Naming Notice**: Consistent with GPLv3 Section 7, the source code licence does not grant permission to use the **"Mise Sentinel"** or **"Mise Browser"** names or project logos on modified forks or unofficial distributions. Forks must rebrand and avoid official update or feed endpoints.

***

## 5. Related Documentation

* [Terminal Security & Mise Sentinel Overview](/guide/terminal-oversight)
* [Command Palette Reference](/reference/command-palette)
* [Configuration Files Reference](/reference/configuration)
* [Security Policy](/guide/security-policy)

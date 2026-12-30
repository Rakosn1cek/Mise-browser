# Mise Sentinel Security Suite

**Mise Sentinel** is Mise Browser's local-only static analysis and supply-chain protection module. It statically analyses downloads, scripts, packages, and links inside an isolated `worker_threads` worker (local-only, zero telemetry), with **zero CPU or RAM overhead when disabled**.

::: info HONEST THREAT MODEL
Mise Sentinel runs **100% locally by default** and never claims a file is guaranteed "safe". Clean scans report `"No known threats or suspicious patterns detected."` All optional network features are off by default and **unconditionally disabled in Private Mode** (`MisePrivateProfile`).
:::

***

## 1. Sentinel Documentation Map

Use the sub-pages below to explore each area of Mise Sentinel without wading through a single long manual:

* **[Scanning, AST Sandbox & Dissectors](/guide/sentinel-scanning-and-dissectors)**: Script/URL scanner, Pre-Click Risk Preview, Attack Narrative, bounded AST Sandbox, macOS & Windows dissectors, Quarantine Vault, and Local CDR Download Sanitiser.
* **[DevShield & Supply-Chain](/guide/sentinel-devshield)**: `package.json`, `requirements.txt`, `Cargo.toml`, Arch Linux AUR `PKGBUILD` & `.install` auditing, GitHub/GitLab `SHA256SUMS` verification, and UserScript & UserStyle pre-flight auditing (with one-click installed item inspection).
* **[Social Guard & Form-Skimmer](/guide/sentinel-social-guard)**: ClickFix clipboard guard, lookalike credential guard, BitB/scareware trap detector, download synergy, and live form-skimmer heuristic.
* **[Signed Feeds & Community](/guide/sentinel-feeds-and-community)**: Feed Audit tab, PII-scrubbed candidate submission, exportable Audit Receipts, and the automated Ed25519 signed feed pipeline.

***

## 2. Enabling & Configuring Mise Sentinel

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

## 3. Opening the Security Console

![Mise Sentinel Security Console](/screenshots/sentinel-console.webp)

You can open the **Mise Sentinel Security Console** from anywhere in Mise Browser:

* **Command Palette (`Ctrl + P` or `:`)**: Search `Open Mise Sentinel Security Console`, `Open Mise Sentinel Quarantine Vault`, `Scan Clipboard with Mise Sentinel`, or `Scan Current Page with Mise Sentinel` (dynamically shown when Sentinel is enabled).
* **Preferences**: Click **Open Security Console** or **Open Quarantine Vault** under **Sentinel**.
* **Right-Click Context Menu**: Right-click any HTTPS link on `aur.archlinux.org`, GitHub, GitLab, Codeberg, Gist, or Pastebin and choose **Scan Link with Mise Sentinel**, or right-click anywhere on an open AUR `PKGBUILD`/`.install`/package page (or supported code-host file) and choose **Scan This Page with Mise Sentinel**.
* **Download & Alert Badges**: Click **Open Report** on a download chip, **Inspect** on a clipboard warning notification, or **Inspect in Security Console** on a Pre-Click Risk Preview pill.
* **Status Bar Shield Pill (`#StatusBarSentinel`)**: Left-click the shield pill in `#StatusBar` to open the Security Console, or Shift+Click / right-click to cycle the active workspace posture.

***

## 4. Workspace Security Postures

Bind one of four security postures to each container workspace (`persist:workspace_<id>`) via **Preferences > Sentinel**, the Workspace Dashboard (`Ctrl + Shift + W`), Shift+Clicking `#StatusBarSentinel`, or running `Cycle Active Workspace Sentinel Posture` in the Command Palette:

* **`Standard` (`STD`)**: Balanced local Sentinel protection inheriting global Preferences.
* **`Hardened / Banking` (`HARD`)**: Forces `sentinel_social_guard` and `sentinel_auto_quarantine` whilst disabling outbound Sentinel lookups.
* **`Research / Triage` (`TRIAGE`)**: Forces `sentinel_social_guard` and `sentinel_preclick_preview` whilst keeping downloads unmoved for manual triage.
* **`Engineering / Supply-Chain` (`ENG`)**: Prioritises package manifest auditing, `SHA256SUMS` verification, and code-host Pre-Click Risk Previews.

In **Private Mode** (`MisePrivateProfile`), outbound network lookups (`preclickPreview`, `hashReputation`, `pkgIntel`, `signedFeeds`) and disk quarantine writes remain unconditionally disabled regardless of posture. The 3-tier protection level (`Minimal / Off`, `Balanced Guard`, `Full Sentinel`) can be changed anytime in **Preferences > Mise Sentinel**.

***

## 5. Brand & Licensing Notice

* **Engine vs. Signed Feed Model**: The Mise Sentinel scanning engine is open-source under GPLv3, whilst curated threat signatures and kill-chain scoring rules are distributed as Ed25519-signed feeds in official builds.
* **Brand & Naming Notice**: Consistent with GPLv3 Section 7, the source code licence does not grant permission to use the **"Mise Sentinel"** or **"Mise Browser"** names or project logos on modified forks or unofficial distributions. Forks must rebrand and avoid official update or feed endpoints.

***

## 6. Related Documentation

* [Terminal Security & Mise Sentinel Overview](/guide/terminal-oversight)
* [Command Palette Reference](/reference/command-palette)
* [Configuration Files Reference](/reference/configuration)
* [Security Policy](/guide/security-policy)

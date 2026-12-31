# Privacy Policy

**Effective Date:** 30 September 2026  
**Applies To:** Mise Browser (Electron Edition)

Mise Browser is designed with a fundamental promise: **your browsing activity belongs exclusively to you, and your data stays on your local machine.**

---

## Zero Telemetry & Zero Profiling

Mise Browser **does not collect, transmit, sell, or monitor any personal data or usage metrics**:

* **No Analytics:** There are no tracking SDKs, telemetry beacons, or metric collectors built into Mise.
* **Zero External CDN Dependencies:** The application chrome and user interface do not load assets, stylesheets, or webfonts from remote CDNs or third-party servers. All styling, icons, and interface fonts are bundled locally within the application package, preventing third-party IP tracking on startup and guaranteeing full offline functionality.
* **No Remote Crash Reports:** The browser does not transmit crash traces, memory dumps, or error logs to any remote server.
* **No Profiling or Phone-Home:** The application binary never phones home to track user identity, IP history, or usage statistics. To keep you informed of critical security patches, Mise performs an anonymous HTTPS query directly to the public GitHub Releases API (`api.github.com`) once every 24 hours. This query transmits zero personal identifiers, browsing data, search tokens, or system fingerprints. Update check errors (such as network timeouts or rate limits) are reported transparently in the user interface and logged only to local in-memory diagnostic buffers without external reporting.
* **No Search Interception:** Search queries entered into the status bar address bar or Command Palette route directly and exclusively to your chosen search engine (defaulting to DuckDuckGo).

---

## Local Data Storage

All data created during your browsing sessions is stored strictly on your local filesystem under `~/.config/mise-browser/`:

| File | Purpose | Storage Format |
| :--- | :--- | :--- |
| `config.json` | Hardware settings, sleep timeout, trusted domains, split view ratio | Plaintext JSON |
| `session.json` | Workspaces, active tab URLs, titles, hibernate scroll offsets, split view state | Plaintext JSON |
| `history.json` | Browsing history with page titles and visit timestamps | Plaintext JSON |
| `bookmarks.json` | Saved bookmarks and custom folder trees | Plaintext JSON |
| `quickmarks.json` | Single-key speed-dial navigation mappings | Plaintext JSON |
| `notes/` | Local Markdown notes (`notes/*.md`, migrated from `notes.md` to `Quick Notes.md`) | Plaintext Markdown |
| `reminders/` | Local scheduled reminders (`rem_*.json`, `0700`) | Plaintext JSON |
| `keybinds.json` | Customised keyboard shortcut mappings | Plaintext JSON |
| `permissions.json` | Granular per-domain hardware sensor permissions (`0600`) | Plaintext JSON |
| `notifications.json` | Persisted notification feed for non-private workspaces (max 50, `0600`) | Plaintext JSON |
| `recent-downloads.json` | Canonical path allowlist for recent non-private downloads (max 50, `0600`) | Plaintext JSON |
| `mobile-peers.json` | Paired Android device keys for opt-in Mobile Sync (`0600`, Mise Mobile in development) | Encrypted via `safeStorage` (or `0600` local AES-256-GCM `mobile-sync.key` fallback) |
| `mobile-sync.key` | Local AES-256-GCM wrapping key for Mobile Sync when OS keyring `safeStorage` is unavailable (`0600`) | Random 256-bit key |
| `sync-tombstones.json` | 30-day deletion tombstones for opt-in Mobile Sync (`0600`, Mise Mobile in development) | Plaintext JSON |
| `user.css` | Optional user stylesheet overrides | Plaintext CSS |
| `user.js` | Optional user script automation scripts | Plaintext JavaScript |

Persistent Chromium session data, cookies, and local storage caches reside in workspace partition folders (`Partitions/mise_ws_<workspace>/`). Cookies and tokens written by Chromium are encrypted at rest via Electron `safeStorage`, bound directly to your host operating system credential keyring (`libsecret` / GNOME Keyring / KWallet on Linux, Keychain on macOS, DPAPI on Windows).

You can inspect, back up, or erase any of these files directly using standard Linux file utilities at any time.

---

## Workspace Container Isolation

Mise implements multi-account container partitions using dedicated Electron session partitions (`persist:mise_ws_<workspace>`):

* **Cookie Separation:** Cookies, cache, local storage, and IndexedDB data are strictly confined within each workspace partition.
* **Zero Cross-Contamination:** A tracker or cookie set in Workspace 1 cannot inspect or correlate sessions in Workspace 2.
* **Surgical Session Flushes:** Closing tabs flushes memory stores to disk cleanly without sharing state across profiles.

---

## Volatile Private Browsing

Pressing **Ctrl + Shift + P** activates Private Browsing Mode:

* Operates in an isolated, volatile in-memory session partition (`MisePrivateProfile`).
* Leaves zero disk traces: no history entries, cookies, or cache files are written to storage.
* Terminating private mode or quitting the application instantly wipes the volatile partition from memory.

---

## Built-in Shields & Fingerprint Mitigation

Mise actively protects your privacy against third-party web trackers:

* **In-Process Request Blocking:** Network requests are filtered locally using Ghostery's block engine to neutralise marketing trackers, ads, and telemetry scripts before packets leave your machine.
* **Local Threat Shield:** Enabled by default (`threat_protection: true` on fresh configurations), requests are evaluated locally against Standard (HaGeZi `tif.medium.txt`) or Strict (HaGeZi `tif.txt`, Abuse.ch URLhaus, and OpenPhish) threat intelligence feeds refreshed every 4 hours with zero outbound URL telemetry. An optional k-anonymity 4-byte SHA-256 prefix reputation check (`threat_shield_realtime_lookup`) is disabled by default and unconditionally disabled in Private Mode.
* **Local-First Mise Sentinel:** Enabled by default (`sentinel_enabled: true`) with a Preferences opt-out and a lazy worker thread that incurs zero RAM/CPU cost when idle. Mise Sentinel statically analyses downloads, pastes, and gist links against known attack patterns before they touch disk (local-only, zero telemetry). All optional online lookups (hash reputation, package registry checks, signed rule feeds, and hover previews) remain off by default and are unconditionally disabled in Private Mode (`MisePrivateProfile`).
* **Opt-In URL Tracking Protection:** When enabled in Preferences (`url_tracking_protection`), known marketing and click-tracking query parameters (`utm_*`, `fbclid`, `gclid`, `msclkid`, and domain-scoped tokens) are stripped locally from `GET` navigations, copied links, and shared links whilst exempting Trusted Sites and OAuth/signed URLs.
* **Opt-In Zero-Trust Translation:** Language translation (`translation_enabled`) is disabled by default and requires acknowledging an explicit operational security confirmation modal before activation. Translation requests run exclusively through host-only IPC, strip `Cookie`, `Referer`, `Origin`, and `User-Agent` headers, block private-IP redirects and HTTPS-to-HTTP downgrades, and never inject third-party scripts or mutate live webpage DOM nodes.
* **Opt-In Local Mobile Sync (Mise Mobile in Development):** Disabled by default (`mobile_sync_enabled: false`, binds zero ports). When enabled for the upcoming Mise Mobile Android browser (currently in development), sync runs strictly over local LAN or personal VPN (zero cloud relays) using end-to-end encryption (X25519 + HKDF-SHA256 + AES-256-GCM), unconditionally excludes the `Private` workspace, and keeps Desktop History sync off by default (`mobile_sync_history: false`, capped at 500 entries).
* **Fingerprint Farbling:** Injects subtle, domain-bound mathematical noise into Canvas, WebGL, and Audio API outputs and disables `WEBGL_debug_renderer_info` on untrusted sites (exempting Trusted Sites) to disrupt passive browser fingerprinting.
* **Identity Standardisation:** Removes Electron and Mise application tokens from HTTP headers and Client Hints to present a standard Linux Chromium profile. An exception applies to Google's authentication portal (`accounts.google.com`), which receives Electron's native User-Agent so sign-in succeeds cleanly.
* **WebRTC Leak Protection & IP Handling:** Prevents STUN and ICE probes from exposing local LAN IP addresses or bypassing VPN/proxy tunnels. Users can select from four policies in Preferences (Balanced, Strict / Proxy Safe, Disabled, or Permissive) and toggle protection from the Command Palette.
* **Trusted Domains Bypass:** Explicitly whitelisted domains (e.g. banking portals and payment checkouts) bypass fingerprint farbling to prevent fraud-detection false positives.

---

## DNS-over-HTTPS (DoH) & Third-Party Resolvers

Mise Browser includes an optional client-side selector for DNS-over-HTTPS (DoH) within Preferences:

* **Disabled by Default:** DoH is disabled by default. The browser relies on standard operating system network name resolution unless explicitly enabled by the user.
* **No Middleman or Proxying:** Mise Browser does not operate, intermediate, log, or proxy DNS traffic. When DoH is enabled, encrypted DNS requests travel directly from the user's device to the selected resolver endpoint.
* **Third-Party Terms & Disclaimers:** When selecting an external resolver (such as Quad9, Mullvad, or Cloudflare), queries are subject to the independent privacy policy, logging practices, and service terms of that specific operator. The developer of Mise Browser does not control, audit, or guarantee third-party resolver availability or practices.
* **Operational Security Advisory & Limitation of Liability:** While DoH encrypts domain lookups against local ISP inspection, it does not provide complete anonymity, cloak origin IP addresses, bypass destination IP blocks, or prevent Server Name Indication (SNI) inspection unless Encrypted Client Hello (ECH) is supported by the destination host. Users operating in hostile, monitored, or legally restrictive environments must assess their own threat models and assume all risk associated with their network configuration. In accordance with the GNU General Public Licence v3.0, this software is provided "as is", without warranty of any kind, and the developer accepts no liability for any legal, regulatory, or operational consequences resulting from the use or configuration of this feature.
* **Per-Partition Proxy & PAC Routing:** Users can optionally configure global or per-partition proxies (`socks5://`, HTTP/HTTPS, or PAC scripts) in Preferences. Embedded credentials are never stored, proxied sessions automatically enforce `disable_non_proxied_udp` for WebRTC, and `socks5://` rules resolve DNS remotely through the configured proxy.
* **Opt-in SponsorBlock (YouTube):** Disabled by default (`sponsorblock_enabled: false`) and blocked in `MisePrivateProfile`. When enabled, Mise computes the SHA-256 hash of the YouTube video ID locally and sends only the first 4 hex characters to `sponsor.ajay.app` with zero cookies or full video IDs.

---

## Credential & Password Management

Mise Browser intentionally excludes built-in password saving and internal credential vaults:

* **Elimination of Malware Targets:** Browser-bundled password vaults represent the primary target for infostealers and credential extraction malware. By omitting internal password storage entirely, Mise removes this high-value vulnerability surface.
* **Opt-in External Password Manager Bridge:** Users who want in-browser autofill can enable the **External Password Manager Bridge** (`Ctrl + Shift + L`) in Preferences to query Bitwarden CLI (`rbw` / `bw`), KeePassXC's local Unix socket, or a custom local command (`shell: false`) on explicit user gesture only, strictly scoped to `https://` and `http://localhost` origins with zero auto-submit and zero disk password storage.
* **User Autonomy & External Tools:** Users retain full discretion to employ their preferred dedicated password managers (such as Pass, KeePassXC, Bitwarden, or system keychains) outside the browser's execution perimeter.

---

## Policy on Future Diagnostics and Error Reporting

Should diagnostic or crash-reporting mechanisms be added in future versions of Mise, they will adhere strictly to the following guarantees:

1. **Strictly Opt-In:** Telemetry or crash reporting will always be disabled by default. It will never be activated without explicit, affirmative user opt-in.
2. **Strict Anonymisation:** Diagnostic payloads will be limited strictly to application-level stack traces and runtime error codes.
3. **No PII or URLs:** Crash reports will never contain browsed URLs, page contents, cookie headers, IP addresses, or personal identifiers.
4. **Local Inspection:** Any diagnostic log will be stored locally first, allowing users to inspect the exact payload before choosing to submit it.
5. **Clear Controls:** A prominent toggle in Preferences will permit enabling or disabling diagnostics at any moment.

---

## Data Deletion and User Rights

You maintain complete ownership of your data:

* **Purge History:** Press **Ctrl + Shift + H** to open the Actionable History overlay and delete individual entries or clear all history.
* **Surgical Cookie Clear:** Use Preferences (**F1** or **Ctrl + H**) to purge cookies for the active domain without affecting unrelated workspaces.
* **Full Reset:** Deleting `~/.config/mise-browser/` completely resets the browser to factory defaults.

---

## Open Source Verification

Mise Browser is open source under the GNU General Public Licence v3.0. You are encouraged to inspect, audit, and build the source code directly from GitHub:

* Repository: [https://github.com/Rakosn1cek/Mise-browser](https://github.com/Rakosn1cek/Mise-browser)

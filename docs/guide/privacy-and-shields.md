# Privacy & Trusted Sites

Mise is engineered to provide strong privacy defaults while ensuring that modern web applications, banking portals, and checkout flows work without artificial roadblocks.

---

## Native Tracker & Ad Blocking

Mise integrates an in-process network request blocker powered by Ghostery's block engine:

- Blocks known marketing trackers, advertising networks, and telemetry collectors natively before outbound network requests leave the browser.
- Operates at the network intercept layer, conserving CPU cycles and network bandwidth on slow or metered connections.
- Requires no external extensions or third-party web store plugins.

### Community Filter List Subscriptions

In Preferences (**F1** or **Ctrl + H**) under **Privacy & Protection**, you can customise your active filter list subscriptions:

* **EasyList (Core Ad Protection)**: Enabled by default. Blocks advertisements, banners, video ads, and intrusive promotional media.
* **EasyPrivacy (Tracking & Telemetry Protection)**: Enabled by default. Neutralises analytics beacons, telemetry endpoints, and behavioural scripts.
* **Cookie Banner Blocking**: Optional toggle (off by default). Blocks only cookie consent banners and GDPR popups using EasyList Cookie and uBlock Cookie Notices, leaving other page overlays untouched.
* **uBlock & EasyList Annoyances**: Optional toggle. Broad annoyance filter suite blocking newsletter nags, in-page notifications, and overlay prompts (also includes the cookie banner lists).
* **Fanboy's Social Media Protection**: Optional toggle. Neutralises third-party social share buttons, like widgets, and embedded platform tracking scripts.
* **uBO Quick Fixes (YouTube & Anti-Adblock)**: Optional toggle (off by default). Subscribes to uBlock Origin's community quick-fixes list for rapidly changing anti-adblock rules.
* **Custom Filter Subscriptions**: Subscribe to additional community filter lists (such as regional lists like EasyList Germany or specialised blocklists). Custom subscriptions must strictly use the `https://` protocol and are guarded against SSRF and private IP disclosures.

All filter list fetching and compilation execute asynchronously off-thread in worker threads without blocking or freezing the browser interface. Serialised rule sets are cached locally on disk with deterministic SHA-256 keys, and updated rules are dynamically hot-swapped across all active container sessions without requiring a browser restart.

### YouTube In-Browser Ad Mitigation

For users who prefer watching YouTube inside the browser rather than offloading to `mpv`, Preferences (**F1** or **Ctrl + H**) includes an opt-in **YouTube In-Browser Ad Mitigation** toggle (`youtube_ad_mitigation: false` by default):

* **Scoped Main-World Pruning**: Runs only on `youtube.com`, `www.youtube.com`, `m.youtube.com`, and `music.youtube.com`, stripping `adPlacements`, `playerAds`, `adSlots`, `adBreakParams`, and `adBreakHeartbeatParams` from `ytInitialPlayerResponse`, `JSON.parse`, and `/youtubei/v1/player`, `/youtubei/v1/ad_break`, and `/youtubei/v1/get_watch` responses.
* **Fallback Ad-Slot Skip**: Watches only `#movie_player` class transitions (`ad-showing` / `ad-interrupting`) to mute, fast-forward short ad slots, and click skip buttons whilst restoring audio state afterwards.
* **Trusted Sites Override**: Automatically bypassed if `youtube.com` is added to **Trusted Sites**. For server-side stitched ads (SSAI), native `mpv` media offload (`Ctrl + Shift + Y` or the `#StatusBarMediaOffload` badge) remains available.

### SponsorBlock (YouTube Segment Skipper)

Preferences (**F1** or **Ctrl + H**) under **Privacy & Protection** also provides an opt-in **SponsorBlock (YouTube Segment Skipper)** toggle (`sponsorblock_enabled: false` by default):

* **K-Anonymity Hash-Prefix Lookups**: Computes the SHA-256 hash of the 11-character YouTube video ID in the main process and queries `sponsor.ajay.app` using only the first 4 hex characters. Full video IDs are never sent in plaintext, and lookups are blocked in `MisePrivateProfile`.
* **Configurable Categories & Undo Toast**: Choose which segment types to skip (`sponsor`, `selfpromo`, `interaction`, `intro`, `outro`, `preview`, `filler`, `music_offtopic`). Skipped segments display a brief Tokyo Night toast with an **Undo skip** button.

---

## Malware & Phishing Protection (Threat Shield)

Mise includes a **Malware & Phishing Protection** toggle in Preferences (**F1** or **Ctrl + H**) under **Privacy & Protection**:

- **Enabled by Default**: Active out of the box (`threat_protection: true`) on fresh configurations, whilst remaining toggleable in Preferences (existing configs with explicit `false` are preserved).
- **100% Local Matching**: Unlike cloud lookup APIs, Mise evaluates both top-level page navigations and subresource requests locally on your device using network-only filter matching (without cosmetic DOM parsing overhead). No visited URLs, prefixes, or browsing timestamps are ever transmitted to external servers.
- **Automatic Background Updates & Conditional/Delta Transfers**: When enabled, the threat feed (~5 MB download, ~9 MB memory footprint) checks every hour and refreshes every 4 hours using `ETag` and `If-Modified-Since` conditional requests (`HTTP 304 Not Modified`), SHA-256 skip-compile checks, and a 15-minute retry cadence on failed refreshes, retaining the last working ruleset atomically (`0o600`). Signed manifest verification (`main/threatManifest.js`) also supports Ed25519 signature checks, monotonic anti-rollback, expiry validation, and compressed `+domain`/`-domain` delta updates with automatic full-snapshot fallback. You can trigger an immediate update via **Refresh Now** in Preferences, which displays `Last good:` status, local check time, upstream feed age, signature state, and transfer type (`Not modified`, `Delta`, or `Full`).
- **Warning Interstitial & Subresource Alerts**: Blocked top-level pages display a clear **Dangerous site blocked** warning screen (`assets/error.html`). Clicking **Advanced** reveals **Proceed (unsafe)**, which permits that hostname for your current session only. To grant a permanent exception, add the domain to **Trusted Sites**. When a page attempts to load blocked malicious subresources (scripts, frames, or XHR), `#StatusBarSecurity` surfaces a live per-tab threat count (`N THREAT(S)`) strictly in memory with zero disk persistence.
- **Defence in Depth**: Pairs seamlessly with **Quad9** in the DNS-over-HTTPS (DoH) selector to combine DNS-layer domain filtering with full URL and subresource inspection (Preferences displays a quick **Use Quad9** tip whenever DoH is set to **Off**). Also includes an opt-in k-anonymity hash-prefix reputation check (`threat_shield_realtime_lookup: false` by default, querying only 4-byte SHA-256 prefixes with offline fail-open and Private mode isolation).
- **Protection Tiers**: Choose between **Standard** (HaGeZi TIF Medium, low memory footprint) and **Strict** (HaGeZi TIF Full paired with Abuse.ch URLhaus and OpenPhish Community feeds). Each feed is fetched independently with fault isolation so one upstream outage never disables the remaining feeds.
- **Feed Attribution**: Powered by [HaGeZi's Threat Intelligence Feeds](https://github.com/hagezi/dns-blocklists) (`tif.medium.txt` / `tif.txt`, GPL-3.0), [Abuse.ch URLhaus](https://urlhaus.abuse.ch/) (CC0), and [OpenPhish](https://openphish.com/).

---

## URL Tracking Protection

Mise includes an opt-in **URL Tracking Protection** toggle in Preferences (**F1** or **Ctrl + H**) under **Privacy & Protection**:

- **Off by Default**: Disabled out of the box (`url_tracking_protection: false`) so all links, analytics parameters, and query strings remain untouched unless enabled. Applies immediately without restarting.
- **100% Local Stripping**: Strips known marketing and click-tracking query parameters (such as `utm_*`, `fbclid`, `gclid`, `gbraid`, `wbraid`, `msclkid`, `mc_eid`, `igshid`, `ttclid`, and HubSpot/Marketo/Matomo tags) locally before outbound `GET` main-frame navigations are sent, alongside domain-scoped tracking keys (`si`, `pp`, and `feature` on YouTube while keeping `v` and `t`, `si` on Spotify, and `s`/`t` on X/Twitter).
- **Clean Copies & Shares**: When enabled, right-clicking links or pages to use **Copy Link Address**, **Copy Markdown Link**, **Send to Mobile (QR Code)**, **Share via Email**, or social share actions removes tracking parameters automatically.
- **Authentication & Compatibility Safeguards**: `POST` requests, subresource requests, Google sign-in hosts, user-configured **Trusted Sites**, and URLs carrying OAuth, SSO, or presigned signature parameters (`X-Amz-Signature`, `redirect_uri`, `code_challenge`, `SAMLRequest`) are exempt. A per-tab redirect loop guard stops repeated redirects if a destination server re-appends parameters.

---

## Opt-In Language Translation (Zero-Trust)

Mise includes an opt-in language translation subsystem designed to eliminate background telemetry, full-page DOM scraping, and heavy client-side neural runtime overhead:

- **Strictly Disabled by Default**: `translation_enabled` defaults to `false`. Until you explicitly enable it and confirm the operational security warning modal in Preferences (**F1** or **Ctrl + H**) under **Privacy & Protection**, context menus omit translation items, Reader View translation shows an inactive notice, and zero network requests are dispatched.
- **Targeted Scope Only**: Translation operates solely on highlighted text via **Translate Selection** in the right-click context menu or distilled article paragraphs inside Native Reader View (**F9**). Live webpage DOM elements are never rewritten and third-party translation scripts are never injected.
- **Main-Process Header Scrubbing**: All translation requests execute exclusively inside the Electron main process (`main/translation.js`) via host-only IPC channels, stripping `Cookie`, `Referer`, and `Origin` headers whilst applying a uniform scrubbed `User-Agent` profile (without Electron, Mise, or machine tokens) and bounding redirects.
- **User-Controlled Providers**: Defaults to local or self-hosted **LibreTranslate** (`http://localhost:5000`, with an optional API key), with support for **Scrubbed Google Translate** (cookie-less `translate.googleapis.com` endpoint requiring no local server), user-supplied **Lingva** or **Mozhi** proxy instances (no third-party proxy URLs are hardcoded), or custom LibreTranslate-compatible endpoints.

---

## Permanent Private Workspace (`Ctrl + Shift + P`)

For volatile browsing sessions where no trace should remain:

- Press **Ctrl + Shift + P** to switch directly to the permanent **Private** workspace (or return to your previous active workspace).
- All navigation inside the Private workspace routes through an isolated, in-memory partition (`MisePrivateProfile`).
- The canvas and sidebar apply a gentle Tokyo Night pale red background tint via CSS `color-mix`, giving clear visual feedback without harsh colours.
- Browsing history, remote favicon lookups, cookies, cache files, and web storage are completely omitted from disk writes and flushed when the browser exits.

---

## Fingerprint Protection & Farbling

Mise actively protects against passive browser fingerprinting:

- **User Agent Standardisation**: Removes Electron and Mise application tokens from HTTP headers and JavaScript `navigator` properties (`userAgent`, `appVersion`, and `userAgentData` client hints) to present a standard Chromium profile. An exception applies to Google's authentication portal (`accounts.google.com`), which receives Electron's native User-Agent so sign-in succeeds cleanly.
- **Canvas & WebGL Farbling**: Applies subtle, imperceptible noise to Canvas data exports (`toDataURL`, `toBlob`, `getImageData`) and rotates WebGL extension order. Fingerprinting auditors such as EFF Cover Your Tracks recognise this as a randomised, non-trackable fingerprint.
- **Hardware Profile Masking**: Standardises `hardwareConcurrency` (8 or 12 cores per domain), `deviceMemory` (8 GB), and OS-matched platform hints, whilst disabling `WEBGL_debug_renderer_info` on untrusted sites (matching Safari, Tor Browser, and hardened Firefox) so zero GPU hardware details are exposed across Windows, macOS, or Linux. Trusted Sites bypass this automatically.
- **Trusted Domains Exemption**: Any domain added to Trusted Sites automatically bypasses farbling, ensuring sensitive fraud-detection checks (like banking) see consistent device metrics.

---

## Trusted Sites (Online Banking & Shopping)

![Privacy and Trusted Sites Configuration](/screenshots/preferences-3.webp)

Modern online banks, Google authentication, and e-commerce sites (such as Amazon or checkout payment gateways) employ sophisticated anti-fraud algorithms. When a browser randomises fingerprints, alters user-agent client hints, or strips verification headers, fraud systems flag the session as suspicious and block logins or payments.

Mise resolves this through the **Trusted Sites** architecture:

- **Shield Indicator**: Every tab in the vertical sidebar features a shield button.
  - **Shield Active (Half Shield)**: Full protection, tracker blocking, and strict isolation are active.
  - **Shield Down (Full Shield)**: The domain is in your Trusted Sites list. Fraud detection signals are kept intact to ensure seamless logins and payment processing.
- **One-Click Whitelisting**: Click the shield icon in any sidebar tab to toggle trust status for that domain immediately. Mise updates your configuration and reloads the tab.
- **Managing Trusted Domains**: In Preferences (**F1** or **Ctrl + H**), open the **Trusted Sites** text area. Enter one domain per line (e.g. `amazon.co.uk`, `accounts.google.com`). All subdomains are covered automatically without requiring a browser restart.

---

## Blocked Sites (Parental & Distraction Controls)

Mise also includes a **Blocked Sites** list for domains you want to block completely across every workspace, including the volatile **Private** profile:

- **Total Blocking**: When a domain is added to Blocked Sites, Mise cancels all main-frame navigations, embedded subframes (`iframe`), popups, scripts, images, media, stylesheets, XHR/fetch calls, and WebSockets for that domain and all of its subdomains.
- **Pop-Up Warning Modal**: Attempting to visit a blocked site displays a centred modal warning (`"This site/domain has been blocked."`) with no one-click bypass button.
- **Conflict Resolution**: Blocked Sites always takes precedence over Trusted Sites. Adding a domain that is currently in Trusted Sites removes it from Trusted Sites automatically.
- **Managing Blocked Sites**: Open **Preferences** (**F1** or **Ctrl + H**) -> **Privacy & Shields** -> **Blocked Sites**, or use the Command Palette (**Ctrl + P**) actions **Manage Blocked Sites** and **Block Current Domain**. Public suffixes (such as `com` or `co.uk`) are rejected automatically to prevent accidental lockouts.

---

## System Policy & Preferences Password Lock

Mise supports two complementary layers for locking down browser configuration:

* **System Policy (`/etc/mise-browser/policies.json`):** On Linux, administrators can deploy a root-owned, non-world-writable JSON file to enforce allowlisted security settings (`allow_local_certificates`, `allow_local_documents`, `doh_provider`, `doh_custom_url`, `webrtc_policy`, `threat_protection`, `threat_shield_tier`, `threat_shield_realtime_lookup`, `translation_enabled`, `blocked_domains`, `trusted_domains`, `sentinel_enabled`, `sentinel_social_guard`, `sentinel_workspace_postures`, `keep_history`). Policy-managed controls display a `"Managed by system policy"` badge in Preferences and reject IPC writes.
* **Preferences Password Lock:** Under **Preferences** -> **Privacy & Protection** -> **Preferences Password Lock**, you can set a local password (salted `scryptSync` hash in `~/.config/mise-browser/preferences-lock.json` with `0600` permissions) to lock Privacy & Protection controls and Permission Vault overrides on shared devices, with session unlock, manual re-lock, and configurable idle auto-lock. Local locking deters casual UI changes on shared devices, whilst `/etc/mise-browser/policies.json` enforces OS-level administrative control that cannot be unlocked locally.

### Setting Up `/etc/mise-browser/policies.json`

`/etc/mise-browser/policies.json` is separate from **Preferences Password Lock** (**Enable Lock** only creates `~/.config/mise-browser/preferences-lock.json`). An administrator creates the system policy file manually with `root` privileges:

1. Create the system policy directory:
   ```bash
   sudo mkdir -p /etc/mise-browser
   ```
2. Create `/etc/mise-browser/policies.json` with the allowlisted keys you want to enforce:
   ```json
   {
     "doh_provider": "quad9",
     "webrtc_policy": "disable_non_proxied_udp",
     "threat_protection": true,
     "blocked_domains": ["example.com"]
   }
   ```
3. Set `root` ownership and non-world-writable permissions (Mise rejects world-writable files, symlinks, and directories):
   ```bash
   sudo chown root:root /etc/mise-browser/policies.json
   sudo chmod 644 /etc/mise-browser/policies.json
   ```
4. Restart Mise Browser and open **Preferences** -> **Privacy & Protection**. Enforced controls are disabled and marked with a **Managed by system policy** badge.

---

## Granular Permission Vault & Sensor Lockdown

Mise provides a per-domain Permissions Vault that strictly isolates hardware sensor access:

* **Managed Sensors**: Controls camera, microphone, geolocation, notifications, and clipboard access.
* **Per-Domain Memory**: In standard workspaces, permissions granted or revoked are remembered on a per-domain basis in `~/.config/mise-browser/permissions.json` using atomic file writes.
* **Interactive Status Bar Popover**: Click the permission shield icon in the status bar to view all sensor privileges for the active domain and toggle them on the fly.
* **Vault Management in Preferences**: Open **Preferences** (**F1** or **Ctrl + H**) and navigate to **Permissions Vault** to search, inspect, or revoke domain permissions individually or perform a complete reset.
* **Zero-Trust Private Profile**: When browsing in the Private workspace (`MisePrivateProfile`), an unconditional Zero-Trust policy applies. All sensor requests are rejected immediately to guarantee zero identity leakage or physical environment fingerprinting.

### Notifications, Global Mute, & Web Push Support

* **Persisted Global Mute**: Right-click the bell icon in the sidebar to mute or unmute all notifications (`global_notifications_enabled` in `~/.config/mise-browser/config.json`). When muted, OS desktop alerts are suppressed and website `notifications` permission checks and requests fail closed without prompting.
* **Vault Consistency**: For sites without an explicit `allow` rule in the Permissions Vault, synchronous notification permission checks report denied until the user grants access via the interactive prompt banner or Permissions Vault.
* **Foreground Web Notifications**: Permitted websites calling `new Notification(...)` on awake tabs in standard workspaces are forwarded to the **Web** category inside the Notifications & Activity Overlay (**Ctrl + Shift + N**).
* **Upstream Electron Web Push Limitation**: Background push alerts via `ServiceWorkerRegistration.pushManager` (used by sites such as Reddit and X.com) depend on Google Firebase Cloud Messaging (FCM), which upstream Electron omits. Additionally, hibernated tabs pause in-page polling and WebSockets until woken.

---

## WebRTC Leak Protection & IP Handling

Web Real-Time Communication (WebRTC) can inadvertently expose your local network IP address or bypass VPN tunnels through STUN and ICE candidate harvesting. Mise provides granular policy controls to protect your origin identity:

* **Balanced (`default_public_interface_only` - Default)**: WebRTC uses the default public network interface only. It eliminates private LAN IP disclosure while maintaining full compatibility with web conferencing tools (Google Meet, Discord, Zoom).
* **Strict / Proxy Safe (`disable_non_proxied_udp`)**: Disables non-proxied UDP bindings, forcing WebRTC media traffic strictly through your configured proxy or VPN tunnel.
* **Disabled (`disable`)**: Completely disables WebRTC peer connections inside webviews.
* **Permissive (`default_public_and_private_interfaces`)**: Standard Chromium behaviour without interface filtering.

You can adjust the active policy in Preferences under **Privacy & Protection**, or toggle protection on the fly using the Command Palette (**Ctrl + P**).

---

## Site Data & Container Cookie Management

Mise provides a two-tier approach to cookie and cache management, avoiding the indiscriminate "login amnesia" of traditional privacy browsers:

### 1. Active Tab Domain Purging (Preferences)

When debugging a specific website or clearing lingering session tokens for the active page:

1. Open **Preferences** (**F1** or **Ctrl + H**) and navigate to **Privacy & Protection**.
2. **Clear Site Cookies**: Surgically deletes cookies matching the active tab's domain without logging you out of unrelated sites in other tabs.
3. **Clear Cache**: Flushes the local Chromium disk and memory cache for the active container.

### 2. Workspace Container Cookie Inspector (Dashboard)

To audit and manage storage across entire profiles without affecting other workspaces:

1. Open the **Workspace Dashboard** (**Ctrl + Shift + W**).
2. Every workspace displays an active partition pill (e.g. `persist:work` or `volatile`) and its real-time stored cookie count.
3. Click the cookie purge icon button next to any workspace to clear all stored cookies in that container partition. An explicit confirmation dialogue ensures you do not inadvertently sign out of active workflows.

---

## DNS-over-HTTPS (DoH) Selector

Mise Browser provides an optional client-side DNS-over-HTTPS (DoH) selector to encrypt domain name resolution requests against local network eavesdropping and ISP inspection.

### Configuration & Placement

The DoH selector is located exclusively within the Preferences overlay under **Privacy & Protection** (**F1** or **Ctrl + H**). To preserve an uncluttered interface and avoid accidental switching, it is deliberately excluded from the Command Palette, status bar, and keyboard shortcuts.

### Supported Resolvers

* **System Resolver (Default / Off):** Relies on standard operating system network name resolution out of the box. No external HTTPS DNS tunnels are established.
* **Quad9 (`quad9`):** Routes encrypted queries to `https://dns.quad9.net/dns-query`. Operated by a non-profit foundation in Switzerland with integrated threat intelligence blocking.
* **Mullvad (`mullvad`):** Routes encrypted queries to `https://dns.mullvad.net/dns-query`. Adheres to strict Swedish privacy laws with zero logging.
* **Cloudflare (`cloudflare`):** Routes encrypted queries to `https://cloudflare-dns.com/dns-query` (1.1.1.1) for high-performance global anycast resolution.
* **Custom HTTPS Resolver (`custom`):** Enables a custom input field allowing you to specify any trusted DoH endpoint template (e.g. `https://dns.example.com/dns-query`). The URL must strictly use the `https://` scheme and remain within 512 characters. If an invalid or non-HTTPS URL is supplied, Mise safely falls back to standard system resolution.

> [!WARNING] Operational Security Advisory
> When DoH is enabled, domain lookups travel directly to the chosen provider and are subject to their independent terms and privacy policy. While DoH protects lookups against local ISP monitoring, it does not guarantee anonymity, cloak your origin IP address, or prevent Server Name Indication (SNI) inspection unless the destination host supports Encrypted Client Hello (ECH). Use is at your sole discretion and risk.

***

## Per-Partition Proxy & PAC Routing

Mise Browser lets you route either the entire browser, a single workspace, or Private Profile through a proxy (such as Tor, an SSH tunnel, a corporate HTTP proxy, or a selective Proxy Auto-Config rule set).

To open these settings, go to **Preferences** (**F1** or **Ctrl + H**) -> **Privacy & Protection** -> **Network & Proxy Routing**, or run **Open Proxy & PAC Routing Settings** from the Command Palette (**Ctrl + P**).

### What Each Setting Means

* **Scope (top-right dropdown)**: Chooses which part of the browser you are configuring:
  * **Default (All Workspaces)**: The baseline rule used by every workspace unless overridden.
  * **A specific workspace (e.g. `Workspace 1`)**: Applies only to tabs inside that workspace container.
  * **Private Profile (`MisePrivateProfile`)**: Applies only to Private Mode tabs.
* **Routing Mode**:
  * **Inherit Default** *(workspaces and Private Profile only)*: Uses whatever is configured under **Default (All Workspaces)**.
  * **System Proxy (Default)**: Follows your operating system's proxy settings.
  * **Direct (No Proxy)**: Connects straight to the internet, ignoring any system-wide proxy.
  * **Manual Proxy Servers**: Sends all traffic in that scope through the proxy server you enter.
  * **PAC Script / Domain Rules**: Uses a Proxy Auto-Config (PAC) script or your own per-domain list so only specific websites go through a proxy whilst everything else stays direct.
* **Proxy Server Rules** *(shown in Manual Proxy Servers mode)*: The proxy address to connect through:
  * `socks5://127.0.0.1:9050` for a local Tor or SOCKS5 tunnel.
  * `http=127.0.0.1:8080;https=127.0.0.1:8080` for an HTTP/HTTPS proxy.
* **Bypass Rules** *(shown in Manual Proxy Servers mode)*: Comma-separated addresses that should skip the proxy. The default `<local>` keeps local addresses (such as `localhost`, `127.0.0.1`, or your router) direct.
* **PAC URL** *(shown in PAC Script / Domain Rules mode)*: Optional address of an existing PAC file, either an `https://` URL or a local `.pac` file stored inside `~/.config/mise-browser/pac/`.
* **Domain Rules (`Host Pattern` + `Proxy Directive`)** *(shown in PAC Script / Domain Rules mode)*: An easy rule builder so you do not need to write JavaScript by hand. Enter a domain pattern (such as `*.imgur.com` or `check.torproject.org`) and a PAC proxy directive (such as `SOCKS5 127.0.0.1:9050`, `PROXY 127.0.0.1:8118`, or `DIRECT`), then click **Add Rule**. Any website not matching a rule connects via `DIRECT`.
* **Apply Proxy Routing**: Saves your changes and applies them immediately to open tabs without restarting Mise.
* **Test URL Resolution**: Checks how Mise will route a given `http://` or `https://` URL for the selected scope. A result like `DIRECT` means no proxy will be used; `SOCKS5 127.0.0.1:9050` or `PROXY 127.0.0.1:8080` confirms traffic will use that proxy. You can also check the currently open tab at any time from the Command Palette via **Test Active Tab Proxy Resolution**.

### Common Setups

* **Route Private Profile through local Tor**: Select **Private Profile (`MisePrivateProfile`)** as the Scope, choose **Manual Proxy Servers**, enter `socks5://127.0.0.1:9050`, and click **Apply Proxy Routing**. Your normal workspaces stay direct while Private Mode uses Tor.
* **Send only specific websites through a proxy (for example when a VPN IP is blocked)**: Select your Scope, choose **PAC Script / Domain Rules**, add a rule with host pattern `*.imgur.com` and directive `SOCKS5 127.0.0.1:9050`, and click **Apply Proxy Routing**. Only matching domains use the proxy; all other sites stay direct.
* **Use an SSH SOCKS5 tunnel**: Start `ssh -D 1080 user@your-server` in a terminal, select **Manual Proxy Servers**, enter `socks5://127.0.0.1:1080`, and click **Apply Proxy Routing**.

### Built-in Privacy & Safety Guarantees

* **Automatic WebRTC Leak Protection**: Whenever a workspace or Private Profile uses an active proxy, Mise automatically tightens WebRTC to `disable_non_proxied_udp` so media traffic cannot bypass the proxy. Switching back to `Direct` or `System` restores your configured WebRTC baseline.
* **Remote DNS Resolution on SOCKS5**: Using `socks5://` instructs Chromium to resolve domain names through the proxy rather than your local ISP.
* **No Stored Passwords**: Embedded credentials (`user:pass@`) in proxy rules or PAC URLs are rejected and never saved to `config.json`.
* **Status Bar Visibility**: When the active workspace or Private Profile is routed through a proxy or PAC rule, the partition badge in the bottom status bar displays `· Proxy` or `· PAC`, and hovering over it shows the active route summary.
* **Process Isolation**: Per-partition proxy rules apply only to that container's webviews; other workspaces and background application updates remain unaffected.

***

## Zero Remote Asset Leakage & Bundled Dependencies

Mise guarantees complete network silence on startup:

- **Local Asset Bundling**: All icons, stylesheets, and webfonts are bundled locally inside the application package. No third-party CDN connections (such as Cloudflare or Google Fonts) are initiated when opening the browser.
- **Strict Content Security Policy**: The application shell enforces a strict Content Security Policy (`default-src 'self'`, `form-action 'none'`), blocking unauthorised external script, style, form submission, or object injections.

***

## Site Certificate Verification & TLS Inspector (`Ctrl + Shift + K`)

Inspect the TLS certificate, issuer chain, validity window, and cryptographic fingerprint of any active page directly from the status bar or keyboard:

* **Keyboard & Status Bar Activation**: Press **Ctrl + Shift + K**, select **Verify Site Certificate / Inspect TLS** from the Command Palette (**Ctrl + P**), or click the connection security badge (`HTTPS`, `LOCAL TLS`, `TLS EXCEPTION`, `HTTP`, `FILE`) on the right side of the status bar.
* **Passive Chromium Observation**: Mise passively records the certificate chain and trust status (`isIssuedByKnownRoot`, `verificationResult`) observed by Chromium's active session without altering Chromium's verification decisions or generating extra background traffic.
* **On-Demand Live Verification (`r`)**: Click **Re-verify Live** (or press **r**) to perform an immediate TLS handshake and view live protocol version and cipher suite details, or press **c** to copy the SHA-256 fingerprint.
* **Private Profile Protection**: In the Private workspace (`MisePrivateProfile`), cache misses never initiate background network connections outside Chromium's session; Mise prompts you to trigger **Re-verify Live** explicitly.
* **Exception Revocation**: When inspecting a site with an active TLS exception (`TLS EXCEPTION`), you can revoke the exception directly from the modal footer.

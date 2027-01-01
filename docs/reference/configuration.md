# Configuration Files

All Mise configurations are stored in standard JSON and Markdown format within your user profile directory:

```text
~/.config/mise-browser/
```

---

## 1. Engine & Preferences (`config.json`)

Controls hardware switches, process limits, privacy whitelists, and search preferences:

```json
{
    "disable_gpu": false,
    "ignore_gpu_blocklist": false,
    "background_throttling": true,
    "smooth_scrolling": false,
    "process_limit": "auto",
    "tab_sleep_timeout_minutes": 15,
    "sidebar_auto_collapse": true,
    "sidebar_width": 260,
    "sidebar_buttons": {
        "top": ["back", "forward", "new-tab", "split-view", "workspaces"],
        "bottom": ["pin-sidebar", "reader-view", "dark-reader", "website-theme", "notifications", "preferences"]
    },
    "startup_behavior": "restore",
    "switch_to_link_tab": true,
    "show_status_bar": true,
    "address_bar_position": "bottom",
    "show_clock": true,
    "clock_format": "datetime",
    "show_window_controls": false,
    "email_handler": "system",
    "search_engine": "https://duckduckgo.com/?q=%s",
    "custom_search_aliases": {
        "aur": "https://aur.archlinux.org/packages?K=%s",
        "nix": "https://search.nixos.org/packages?query=%s",
        "mdn": "https://developer.mozilla.org/en-US/search?q=%s"
    },
    "spellchecker_language": "en-GB",
    "theme": "dark",
    "webview_theme": "dark",
    "seasonal_theme": "auto",
    "theme_colors": {
        "dark": {
            "accent": "#7aa2f7",
            "bg_main": "#1a1b26",
            "bg_sidebar": "#16161e",
            "bg_overlay": "#16161e",
            "text": "#c0caf5",
            "sidebar_opacity": 100,
            "overlay_opacity": 100,
            "sidebar_blur": true,
            "overlay_blur": true
        },
        "light": {
            "accent": "#6d3b09",
            "bg_main": "#e5e5e5",
            "bg_sidebar": "#d4d4d4",
            "bg_overlay": "#d4d4d4",
            "text": "#1a1a1a",
            "sidebar_opacity": 100,
            "overlay_opacity": 100,
            "sidebar_blur": true,
            "overlay_blur": true
        }
    },
    "enable_diagnostics": false,
    "webrtc_policy": "default_public_interface_only",
    "doh_provider": "off",
    "doh_custom_url": "",
    "proxy_settings": {
        "default": {
            "mode": "system",
            "proxy_rules": "",
            "proxy_bypass_rules": "<local>",
            "pac_url": "",
            "pac_rules": []
        },
        "partitions": {}
    },
    "allow_local_certificates": true,
    "allow_local_documents": false,
    "threat_protection": true,
    "threat_shield_tier": "standard",
    "threat_shield_realtime_lookup": false,
    "url_tracking_protection": false,
    "youtube_ad_mitigation": false,
    "sponsorblock_enabled": false,
    "sponsorblock_categories": ["sponsor", "selfpromo", "interaction"],
    "password_bridge_enabled": false,
    "password_bridge_provider": "bitwarden",
    "password_bridge_custom_command": "",
    "keep_history": true,
    "media_offload_enabled": true,
    "media_offload_quality": "1080p",
    "media_offload_pause_tab": true,
    "global_notifications_enabled": true,
    "clear_cache_on_close": false,
    "mobile_sync_enabled": false,
    "mobile_sync_history": false,
    "translation_enabled": false,
    "translation_provider": "libretranslate",
    "translation_endpoint": "http://localhost:5000",
    "translation_target_language": "en",
    "translation_api_key": "",
    "translation_warning_acknowledged": false,
    "sentinel_enabled": true,
    "sentinel_auto_quarantine": false,
    "sentinel_os_av_enabled": false,
    "sentinel_hash_reputation": false,
    "sentinel_pkg_intel": false,
    "sentinel_signed_feeds": false,
    "sentinel_preclick_preview": false,
    "sentinel_social_guard": false,
    "sentinel_muted_rules": [],
    "sentinel_workspace_postures": {},
    "sentinel_status_badge": true,
    "sentinel_onboarding_seen": false,
    "trusted_certificates": [],
    "filter_lists": {
        "easylist": true,
        "easyprivacy": true,
        "cookie_banners": false,
        "annoyances": false,
        "social": false,
        "quick_fixes": false,
        "custom_urls": []
    },
    "trusted_domains": [
        "x.com",
        "amazon.co.uk",
        "accounts.google.com",
        "google.com"
    ],
    "blocked_domains": []
}
```

### Options Description

![Performance and Hardware Preferences](/screenshots/preferences-1.webp)

- **`disable_gpu`**: Set to `true` to disable hardware GPU acceleration on systems with problematic graphics drivers.
- **`ignore_gpu_blocklist`**: Set to `true` on Linux to override Chromium's GPU driver blocklist when testing experimental drivers (default `false`).
- **`background_throttling`**: Throttles timers and delays tasks in background tabs to conserve CPU cycles.
- **`smooth_scrolling`**: Set to `true` to enable kinetic smooth scrolling animations across web pages (requires restart).
- **`process_limit`**: Hard cap on Chromium renderer process forks (`"auto"` or `1` to `16`). When set to `"auto"` (default), Mise automatically scales renderer concurrency (2, 4, or up to 8 processes), GPU memory reservation, and per-partition cache caps based on host RAM and CPU cores across Linux, Windows, and macOS. Selecting a numeric limit in Preferences (Performance & Hardware) or F1 Quick Settings overrides the renderer cap explicitly.
- **`tab_sleep_timeout_minutes`**: Inactivity timeout before background tabs detach and hibernate (5, 15, 30, 60, or 0 to disable).
- **`sidebar_auto_collapse`**: When `true`, collapses the vertical sidebar into a 36px icon strip, expanding smoothly on hover or via shortcut.
- **`sidebar_width`**: Width of the expanded vertical sidebar in pixels (`180` to `420`, default `260`, capped at `40%` on narrow viewports). Can be adjusted by dragging the right edge of the sidebar.
- **`startup_behavior`**: Startup launch behaviour (`restore`, `dashboard`, or `new-tab`). Defaults to `restore` (reopens on the exact active tab and workspace where you left off). When set to `dashboard`, Mise opens the Workspaces Dashboard overlay on launch for instant keyboard selection. When set to `new-tab`, Mise opens the offline Zen Bento New Tab Deck on launch.
- **`switch_to_link_tab`**: When `true` (default), clicking links that open a new tab (`target="_blank"`, `Ctrl+Click`, middle-click, or right-click **Open Link in New Tab** / **Open Image in New Tab**) switches focus immediately. When `false`, link-opened tabs load quietly in the background while keeping your active tab focused. Applies immediately without restarting.
- **`show_status_bar`**: When `true`, displays the 30px footer status bar with modal state, real-time link hover preview, spacious centered address bar pill (when `address_bar_position` is `bottom`), and TLS security status.
- **`address_bar_position`**: Controls where the URL and search bar (`#AddressBarContainer`) is mounted: `bottom` (default, inside `#StatusBar`), `top` (dedicated strip above `#webview-container`), or `sidebar` (inside `#Sidebar` above the tab list). Applies immediately without restarting.
- **`show_clock`**: When `true`, displays a real-time clock and date widget in the sidebar for full screen browsing.
- **`clock_format`**: Date and time display format: `12h` (e.g. 02:45 PM), `24h` (e.g. 14:45), `seconds` (e.g. 14:45:08), or `datetime` (e.g. 15 Oct, 14:45).
- **`show_window_controls`**: When `true`, displays window action buttons (minimise, maximise/restore, close) at the top of the sidebar for desktop environments without native window decorations.
- **`email_handler`**: Choose between `system` (OS default `mailto:`) or webmail providers (Gmail, Zoho, Outlook, Fastmail, ProtonMail).
- **`search_engine`**: Fallback search provider URL when non-URL queries are entered without an alias.
- **`spellchecker_language`**: Dictionary language used for input spellchecking (e.g. `en-GB`, `en-US`, `en-CA`, `en-AU`, `cs`, `de`, `fr`, `es`, `it`, `pt`, `nl`, `pl`, or `disabled`).
- **`theme`**: Interface theme preference (`dark` for Tokyo Night or `light`).
- **`webview_theme`**: Website native theme preference (`dark` or `light`), toggled via the sidebar theme button.
- **`seasonal_theme`**: Controls optional seasonal sidebar visuals (`"auto"`, `"christmas"`, or `"off"`). Defaults to `"auto"` (active between 1 December and 6 January), rendering the festive sidebar watermark and frosted snowflakes when sidebar opacity is below 100%.
- **`allow_local_certificates`**: When `true` (default), permits connections to self-signed TLS certificates on private subnets and local endpoints (192.168.*, 10.*, 172.16-31.*, localhost, .local) for home servers, Cockpit, Proxmox, TrueNAS, and routers. Users on untrusted public Wi-Fi or hostile corporate LANs can set this to `false` in Preferences (or via `/etc/mise-browser/policies.json`) to require strict CA validation on local subnets; connections using local self-signed trust display the `LOCAL TLS` badge in `#StatusBarSecurity`.
- **`allow_local_documents`**: When `true`, permits viewing local documents (`.html`, `.htm`, `.xhtml`, `.txt`, `.svg`, `.pdf`) on demand. Kept `false` by default to uphold Zero-Trust local filesystem isolation, restricting access to safe user directories whilst rejecting sensitive system paths (`/etc`, `/proc`, `/sys`), hidden credential stores, and executable scripts.
- **`threat_protection`**: Local Threat Shield toggle (`true` by default on fresh configurations). When `true`, blocks known phishing, scam, and malware domains across both main-frame navigations and subresources using local threat intelligence refreshed every 4 hours. Evaluated 100% locally with zero outbound URL telemetry.
- **`threat_shield_tier`**: Threat Shield feed tier (`"standard"` or `"strict"`, `"standard"` by default). `"standard"` uses HaGeZi TIF Medium for low memory overhead; `"strict"` combines HaGeZi TIF Full, Abuse.ch URLhaus, and OpenPhish Community with per-feed fault isolation.
- **`threat_shield_realtime_lookup`**: Opt-in k-anonymity URL reputation check (`false` by default). When enabled with a configured HTTPS prefix endpoint, sends only 4-byte SHA-256 URL prefixes with local TTL caching, fails open when offline, and stays disabled in `MisePrivateProfile`.
- **`url_tracking_protection`**: Opt-in URL Tracking Protection toggle (`false` by default). When `true`, strips known marketing and click-tracking query parameters (`utm_*`, `fbclid`, `gclid`, `msclkid`, `mc_eid`, `igshid`, and domain-scoped parameters such as YouTube `si`/`pp`/`feature`) locally from `GET` main-frame navigations, copied links, and shared links. Exempts `trusted_domains`, Google authentication hosts, `POST`/subresource requests, and OAuth/signed URLs. Applies immediately without restarting.
- **`youtube_ad_mitigation`**: Opt-in YouTube in-browser ad mitigation toggle (`false` by default). When `true`, injects a scoped main-world player JSON pruner and `#movie_player` ad-slot fast-forward guard on YouTube hosts whilst respecting `trusted_domains`. Reload open YouTube tabs after toggling.
- **`sponsorblock_enabled`**: Opt-in YouTube SponsorBlock segment skipper (`false` by default). Queries the SponsorBlock hash-prefix API (`sha256(videoId)[:4]`) locally from the main process without sending full video IDs or cookies.
- **`sponsorblock_categories`**: Array of SponsorBlock segment categories to skip when `sponsorblock_enabled` is `true` (defaults to `["sponsor", "selfpromo", "interaction"]`).
- **`password_bridge_enabled`**: Opt-in External Password Manager Bridge toggle (`false` by default). Enables `Ctrl + Shift + L` origin-matched credential lookup without storing passwords inside Mise.
- **`password_bridge_provider`**: Active external password manager backend (`"bitwarden"`, `"keepassxc"`, or `"custom"`; defaults to `"bitwarden"`).
- **`password_bridge_custom_command`**: Optional local executable or command template used when `password_bridge_provider` is set to `"custom"` (maximum 512 characters; newlines and null bytes are rejected).
- **`keep_history`**: When `true` (default), records visited `http:` and `https:` page titles and URLs in `history.json` across standard workspaces (never in the `Private` workspace or ephemeral Glance/Share preview windows). When `false`, stops recording future visits whilst preserving existing records for search and address bar autocomplete until deleted or purged manually.
- **`media_offload_enabled`**: When `true` (default), enables hardware-accelerated video offloading to native `mpv` via `yt-dlp` stream extraction, saving memory and CPU cycles on Linux.
- **`media_offload_quality`**: Target streaming resolution when offloading video to `mpv` (`best`, `1080p`, `720p`, or `480p`). Defaults to `1080p`.
- **`media_offload_pause_tab`**: When `true` (default), automatically pauses HTML5 video in the active tab when offloading to `mpv` to avoid dual audio/video playback and free decoder resources.
- **`global_notifications_enabled`**: When `true` (default), allows OS desktop alerts and permitted website notifications. Right-clicking the sidebar bell toggles and persists this setting; when `false`, desktop alerts are silenced and site `notifications` permission checks and prompts fail closed.
- **`clear_cache_on_close`**: Opt-in cache hygiene toggle (`false` by default). When `true`, automatically purges HTTP disk cache, V8 bytecode cache, Cache API storage, and GPU shader caches across persistent workspace partitions when Mise Browser exits whilst keeping cookies, logins, bookmarks, and history intact. Enabling this trades off startup latency and efficiency: subsequent launches experience slower initial page loads, increased network bandwidth usage, and brief CPU spikes whilst scripts and shaders are re-compiled.
- **`translation_enabled`**: Opt-in Zero-Trust language translation toggle (`false` by default). Enables **Translate Selection** in the webview context menu and in-place paragraph translation inside Native Reader View (`F9`). Enabling in Preferences requires acknowledging the operational security warning modal.
- **`translation_provider`**: Translation backend mode (`libretranslate`, `google_scrubbed`, `mozhi`, `lingva`, or `custom`). Defaults to `libretranslate`.
- **`translation_endpoint`**: HTTP or HTTPS base URL for the configured translation service (defaults to `http://localhost:5000`; must be user-supplied when using `lingva` or `mozhi`; ignored when using `google_scrubbed`). Rejects non-HTTP/HTTPS schemes and URLs containing embedded credentials.
- **`translation_target_language`**: Target ISO language code for translations (defaults to `en`).
- **`translation_api_key`**: Optional API key string (maximum 256 characters) sent in the JSON payload to protected LibreTranslate or custom compatible servers.
- **`translation_warning_acknowledged`**: Boolean recording whether the user has acknowledged the translation operational security notice (`false` by default).
- **`sentinel_enabled`**: Master switch for **Mise Sentinel** (`true` by default, with a Preferences toggle to disable cleanly). Statically analyses downloads, pastes, and gist links against known attack patterns before they touch disk (local-only, zero telemetry) inside a lazy isolated worker thread (zero RAM/CPU overhead when idle or disabled).
- **`sentinel_auto_quarantine`**: Automatically moves `Danger` downloads into `0o600` quarantine storage under `~/.config/mise-browser/quarantine/` (`false` by default; in-memory only in `MisePrivateProfile`).
- **`sentinel_os_av_enabled`**: Requests an optional local second opinion from an installed host OS scanner such as ClamAV, Defender, or Gatekeeper (`false` by default).
- **`sentinel_hash_reputation`**: Opt-in SHA-256 hash-only lookup against CIRCL hashlookup / MalwareBazaar (`false` by default; unconditionally disabled in `MisePrivateProfile`).
- **`sentinel_pkg_intel`**: Opt-in package existence and age lookup against npm, PyPI, crates.io, and OSV.dev (`false` by default; unconditionally disabled in `MisePrivateProfile`).
- **`sentinel_signed_feeds`**: Opt-in Ed25519-signed community rule and hash feed updates (`false` by default; unconditionally disabled in `MisePrivateProfile`).
- **`sentinel_preclick_preview`**: Opt-in 300 ms hover-intent risk preview pill on supported code hosts (`false` by default; unconditionally disabled in `MisePrivateProfile`).
- **`sentinel_social_guard`**: Opt-in local-only Social Engineering & ClickFix clipboard, BitB, and lookalike domain guard (`false` by default; allowed in `MisePrivateProfile`).
- **`sentinel_muted_rules`**: Array of Sentinel rule IDs muted by the user (`[]` by default).
- **`sentinel_workspace_postures`**: Object mapping workspace names to Sentinel security postures (`standard`, `hardened`, `research`, `engineering`; `{}` by default, maximum 64 entries).
- **`sentinel_status_badge`**: Displays the `#StatusBarSentinel` posture and session threat-counter pill in `#StatusBar` (`true` by default).
- **`sentinel_onboarding_seen`**: Boolean tracking whether the 3-tier first-run protection selector has been shown (`false` by default).
- **`trusted_certificates`**: Array of host and port endpoints explicitly permitted to bypass TLS certificate verification (e.g. `["192.168.1.61:9090"]`).
- **`filter_lists`**: Object configuring active adblocking and tracker filter list subscriptions:
  - **`easylist`**: Enables core EasyList ad and banner blocking rules (default: `true`).
  - **`easyprivacy`**: Enables EasyPrivacy tracker and analytics blocking rules (default: `true`).
  - **`cookie_banners`**: Enables dedicated EasyList Cookie Notice blocking rules without enabling full annoyances (default: `false`).
  - **`annoyances`**: Enables uBlock and EasyList annoyances rules for cookie notices and popups (default: `false`).
  - **`social`**: Enables Fanboy social media widget blocking rules (default: `false`).
  - **`quick_fixes`**: Enables uBlock Origin's opt-in `quick-fixes.txt` community list (default: `false`).
  - **`custom_urls`**: Array of custom HTTPS community filter list URLs.
- **`theme_colors`**: Custom visual colour palette and opacity settings per theme mode:

![Appearance and Visual Theme Preferences](/screenshots/preferences-2.webp)
  - **`accent`**: Primary highlight colour for active tabs, borders, and controls (defaults to `#7aa2f7` in dark, `#6d3b09` in light, with curated mode-tailored preset palettes including neutral washed out white, light grey, and black tones).
  - **`bg_main`**: Base window and frame canvas background colour.
  - **`bg_sidebar`**: Vertical sidebar background colour.
  - **`bg_overlay`**: Background colour for overlays, modals, and popovers.
  - **`text`**: Primary text and icon foreground colour.
  - **`sidebar_opacity`**: Sidebar background translucency percentage (5% to 100%). Setting this below 100% enables a transparent, frameless window (`transparent: true`, `frame: false`, plus `enable-transparent-visuals` on Linux) so the desktop shows through `#Sidebar`. A restart is required when switching between 100% opaque and below 100%.
  - **`sidebar_blur`**: Enables or disables frosted-glass backdrop blur behind the expanded Auto-Collapse sidebar over webpages when `sidebar_opacity` is below 100% (default `true`). Desktop see-through blur behind a pinned transparent sidebar is handled by the host OS compositor (such as Hyprland or KWin).
  - **`overlay_opacity`**: Modal and overlay translucency percentage (5% to 100%) for Command Palette, Notes, and Preferences.
  - **`overlay_blur`**: Enables or disables frosted-glass backdrop blur on overlays and modals when `overlay_opacity` is below 100% (default `true`).
- **`enable_diagnostics`**: When `true`, enables local in-memory diagnostic ring buffer recording for auditing and issue reproduction (OFF by default for zero telemetry).
- **`webrtc_policy`**: WebRTC IP leak protection policy (`default_public_interface_only`, `disable_non_proxied_udp`, `disable`, or `default_public_and_private_interfaces`). Defaults to `default_public_interface_only` to eliminate local network IP leakage while maintaining VoIP functionality. Use `disable_non_proxied_udp` when routing through VPNs or proxies.
- **`doh_provider`**: Active DNS-over-HTTPS provider (`off`, `quad9`, `mullvad`, `cloudflare`, or `custom`). Disabled by default (`off`), relying on the host operating system's standard resolver.
- **`doh_custom_url`**: Custom HTTPS endpoint URL for DNS resolution when `doh_provider` is set to `custom` (e.g. `https://dns.example.com/dns-query`). Must use the `https://` scheme and remain within 512 characters.
- **`proxy_settings`**: Per-partition proxy and PAC routing configuration (`default` profile plus up to 50 `partitions` overrides keyed by validated partition name such as `persist:workspace-1` or `MisePrivateProfile`). Supported modes are `system`, `direct`, `fixed_servers`, `pac_script`, and `inherit` (partition overrides only). Rejects embedded `user:pass@` credentials and control characters, confines `file://` PAC scripts to `~/.config/mise-browser/pac/`, and compiles up to 100 structured `pac_rules` entries deterministically.
- **`mobile_sync_enabled`**: Opt-in toggle for the local LAN/VPN end-to-end encrypted Mobile Sync server (`false` by default, binding zero ports until enabled). Unconditionally excludes the `Private` workspace and respects Preferences Lock and System Policy.
- **`mobile_sync_history`**: Optional history inclusion when Mobile Sync is enabled (`false` by default, capped at 500 entries).
- **`trusted_domains`**: Array of domains exempted from tracker blocking and fingerprint spoofing.
- **`blocked_domains`**: Array of normalised domains and subdomains blocked unconditionally across every workspace, including `MisePrivateProfile`. Takes precedence over `trusted_domains` and automatically removes any conflicting entry from `trusted_domains` when added.
- **`external_notes_command`**: Optional command or executable used to open notes and clippings (e.g. `obsidian`, `logseq`, `code`, `nvim`). When empty, uses system default Markdown handler. Path resolution is strictly confined to the application configuration directory, safeguarding against directory traversal. Modifying this setting via the interface or IPC triggers an interactive native confirmation prompt before persisting to disk.
- **`custom_search_aliases`**: Key-value map of custom search prefixes and URL templates (with `%s` query placeholder). Typing `<alias> <query>` in the address bar (such as `aur hyprland` or `gh mise`) bypasses fallback engines and routes queries straight to the destination. Users can configure, override, or extend default built-ins directly in Preferences.

---

## 2. Keybindings Map (`keybinds.json`)

Maps internal browser actions to custom keystroke combinations, plus an optional `vim` map for customising all 31 Vim NORMAL mode bindings. See the [Keyboard Shortcuts Reference](/reference/keybinds) for the complete list of action names.

---

## 3. Session State (`session.json`, `session.json.bak`, `session_sentinel.json`)

Maintains persistent workspaces, URLs, titles, Dark Reader preferences, and sleeping tab scroll offsets across restarts:

```json
{
    "current_workspace": "Work",
    "workspaces": {
        "Work": [
            "https://github.com/notifications"
        ],
        "Personal": [
            "https://archlinux.org"
        ]
    },
    "active_tabs": {
        "Work": 0,
        "Personal": 0
    },
    "tab_titles": {
        "Work": ["Notifications"],
        "Personal": ["Arch Linux"]
    },
    "tab_custom_titles": {
        "Work": ["Inbox"],
        "Personal": [""]
    },
    "tab_sleep_states": {
        "Personal": [
            {
                "url": "https://archlinux.org",
                "title": "Arch Linux",
                "scrollX": 0,
                "scrollY": 840,
                "hibernatedAt": 1727299000000
            }
        ]
    },
    "tab_dark_reader": {
        "Work": [true],
        "Personal": [false]
    },
    "tab_tui_mode": {
        "Work": [false],
        "Personal": [false]
    },
    "tab_pinned": {
        "Work": [true],
        "Personal": [false]
    },
    "tab_favicons": {
        "Work": ["https://github.com/favicon.ico"],
        "Personal": ["https://archlinux.org/favicon.ico"]
    },
    "workspace_visuals": {
        "Work": {
            "color": "#9ece6a",
            "glyph": "💼"
        },
        "Personal": {
            "color": "#7aa2f7",
            "glyph": "1"
        }
    }
}
```

### Session Files & Atomic Resilience

- **`session.json`**: The primary session state file. To prevent data corruption during sudden system shutdowns or power cuts, Mise writes updates to a temporary file (`session.json.tmp`) and swaps it via an atomic POSIX rename operation. Contains persistent tab URLs, active tab indices, titles, `tab_custom_titles` (custom sidebar tab names, kept in-memory only for Private), dark reader preferences, `tab_tui_mode` per-tab TUI Mode flags, pinned tabs, and `workspace_visuals` (custom accent colours and single-character glyph badges per workspace). Visual identities for the volatile Private profile are filtered out on disk.
- **`session.json.bak`**: A rolling backup journal automatically updated before every primary session flush. If `session.json` is missing or corrupted, Mise automatically recovers the previous state from this journal.
- **`session_sentinel.json`**: A lifecycle sentinel file recording whether the previous browser process terminated cleanly (`"clean_exit": true`). If an abrupt crash, kill signal, or power failure occurs, the sentinel detects `clean_exit: false` on startup, engages crash recovery mode, forces background tabs to sleep to avert memory spikes, and displays a status bar notice.

---

## 4. Bookmarks & Quickmarks

- **`bookmarks.json`**: An array of saved bookmark objects containing `title`, `url`, and creation timestamp.
- **`quickmarks.json`**: A key-value dictionary mapping single alphanumeric keys to URLs (e.g. `"g": "https://github.com"`).

---

## 5. Notes (`notes/`), Reminders (`reminders/`) & Clippings

- **`notes/`**: Directory (`0700`) storing individual local Markdown notes created in **Notes and Reminders** (**Ctrl + N**) and standalone titled Reader View article exports (**Ctrl + Shift + E**). Existing legacy `notes.md` files are automatically migrated to `notes/Quick Notes.md`.
- **`reminders/`**: Directory (`0700`) storing per-reminder JSON records (`rem_<id>.json`) for scheduled local desktop and in-browser notifications.
- **`clippings/`**: Dedicated directory storing standalone exported Markdown clippings and distilled articles saved for external note tools.

---

## 6. Permissions Vault (`permissions.json`)

Maintains persistent hardware and sensor permissions per domain for non-private workspaces:

```json
{
    "github.com": {
        "clipboard-read": "prompt",
        "notifications": "denied"
    },
    "meet.google.com": {
        "media": "granted",
        "geolocation": "denied"
    }
}
```

- **Sensors Managed**: Media (camera and microphone), geolocation, notifications, and clipboard access.
- **Security Boundaries**: Written atomically to `~/.config/mise-browser/permissions.json` with strict `0600` POSIX file permissions. Private workspaces bypass this file completely, operating under an unconditional Zero-Trust lockdown where all hardware sensor requests are blocked.

---

## 7. Notifications & Recent Downloads (`notifications.json` & `recent-downloads.json`)

- **`notifications.json`**: Persists up to 50 recent notifications (downloads, system alerts, and web events) across restarts using atomic writes with `0600` POSIX permissions. Any `http:` or `https:` URLs stored in `details` or `actionPayload` undergo sensitive query and hash token scrubbing. Notifications emitted inside the volatile `Private` workspace or non-persistent profiles are tagged `ephemeral` and never written to disk.
- **`recent-downloads.json`**: Main-process allowlist storing up to 50 canonical realpaths of completed downloads from persistent workspaces (`0600` POSIX permissions). Enables clicking "Open" on restored download notifications after restart whilst rejecting untracked filesystem paths. Downloads initiated from `MisePrivateProfile` are never recorded.

---

## 8. System Policy & Preferences Lock (`/etc/mise-browser/policies.json` & `preferences-lock.json`)

- **`/etc/mise-browser/policies.json`**: Optional root-owned, non-world-writable JSON file on Linux that enforces allowlisted security and privacy keys (`allow_local_certificates`, `allow_local_documents`, `doh_provider`, `doh_custom_url`, `webrtc_policy`, `threat_protection`, `threat_shield_tier`, `threat_shield_realtime_lookup`, `translation_enabled`, `blocked_domains`, `trusted_domains`, `sentinel_enabled`, `sentinel_social_guard`, `sentinel_workspace_postures`, `keep_history`). Managed keys override `config.json`, reject IPC writes, and show a `"Managed by system policy"` badge in Preferences.
- **`preferences-lock.json`**: Local `0600` JSON file storing a salted `scryptSync` password hash when **Preferences Password Lock** is enabled. Locks Privacy & Protection controls and Permission Vault overrides on shared devices with session unlock, manual re-lock, and configurable idle auto-lock.

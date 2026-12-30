# Local User Scripts & User Styles

Mise Browser provides built-in support for custom user scripts and user styles, delivering the capabilities of extensions like Greasemonkey, Tampermonkey, and Stylus without the heavy memory footprint of a WebExtension background runtime.

---

## Architecture & Benefits

Traditional browser extensions run continuous background service workers and event loops, consuming hundreds of megabytes of RAM even when idle.

Mise replaces this overhead with a filesystem-driven engine:
* **Zero Extension Runtime**: Scripts and styles are plain text files stored directly in `~/.config/mise-browser/`.
* **Automatic Ingestion**: Mise injects matching `.user.js` and `.user.css` files into `<webview>` instances when the Document Object Model is ready (`dom-ready`).
* **Live Inotify Watching**: Modifications made in your favourite text editor are detected in real time. CSS styles update on the fly without refreshing the page.

---

## Why Mise Avoids Full WebExtensions

Mainstream browsers rely on the WebExtensions API (Manifest V2 and V3). While
flexible, this architecture creates significant problems on low-resource and
fanless Linux hardware:

1. **Heavy Background Memory Overhead**:
   Every installed extension typically spawns its own background service
   worker, isolated storage instance, and inter-process communication bus.
   A browser with five or six extensions routinely wastes 300MB to 800MB of
   system memory before any web page has loaded.

2. **Thermal Strain on Fanless Hardware**:
   Persistent background extension workers frequently wake CPU cores to poll
   events, preventing low-power idle C-states and triggering thermal throttling
   on fanless machines.

3. **Supply-Chain Security Risks**:
   Centralised extension stores suffer from a chronic security problem: popular
   extensions are regularly bought by data-collection companies and updated
   silently with tracking code. Mise enforces a strictly local-only policy.
   Only scripts and styles you explicitly save into your local config directory
   can ever execute.

4. **Native Handling of Core Capabilities**:
   When analysing what users actually install extensions for, four use cases
   dominate:
   * **Ad & Tracker Blocking**: Handled natively in Mise with network engine
     blocking via `@ghostery/adblocker-electron`.
   * **Tab Suspension**: Handled natively via Mise true tab hibernation.
   * **Custom Styling**: Handled cleanly via local `~/.config/mise-browser/styles/`.
   * **Page Script Tweaks**: Handled cleanly via local `~/.config/mise-browser/scripts/`.

By handling core browser mechanics in the engine and letting users drop in
clean `.user.js` and `.user.css` files, Mise delivers the exact customisations
users want while maintaining a near-zero idle resource footprint.

::: tip COMMUNITY SCRIPTS & STYLES
Looking for tested customisations like Amazon Dark Mode, Tokyo Night Wikipedia, or YouTube distraction filters? Explore the [Community Scripts Directory](/guide/community-scripts) and the official [Mise-community-scripts repository](https://github.com/Rakosn1cek/Mise-community-scripts).
:::

---

## Directory Locations

User content files are placed inside their respective configuration folders:

```text
~/.config/mise-browser/scripts/         # Local user scripts (*.user.js or *.js)
~/.config/mise-browser/styles/          # Local user styles (*.user.css or *.css)
~/.config/mise-browser/script-storage/  # Persistent JSON stores for GM_setValue
```

Mise automatically creates these directories and populates template examples on startup. Scripts and styles can be managed, imported, created, or opened in an editor directly from **Preferences -> User Scripts & Styles** (or via **Manage User Scripts and Styles** in the Command Palette `Ctrl + P`).

---

## Writing User Scripts (`.user.js`)

Scripts support standard Greasemonkey/Tampermonkey metadata headers:

```javascript
// ==UserScript==
// @name         GitHub Minimalist
// @version      1.0.0
// @description  Streamline GitHub repository navigation
// @match        https://github.com/*
// @exclude      https://github.com/settings/*
// @connect      api.github.com
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @run-at       document-end
// ==/UserScript==

(function() {
    console.log('Mise user script active on GitHub');
})();
```

### Supported Directives
* `@name`: Identifies the script in browser diagnostics and console logs.
* `@version`: Specifies the script version string.
* `@description`: Summary of what the script does.
* `@author`: Script author name or email.
* `@match`: Specifies URL match patterns (e.g. `https://*.example.com/*` or `*://*/*`).
* `@include`: Additional wildcard patterns or regular expressions.
* `@exclude`: Patterns to skip execution on specific paths or subdomains.
* `@connect`: Declares permitted target hostnames for network requests (e.g. `api.github.com`, `*.example.com`, `self`, or `*`).
* `@grant`: Declares intended API permissions (e.g. `GM_xmlhttpRequest`, `GM_setValue`).
* `@require`: Declares HTTP/HTTPS helper library URLs cached locally and SHA-256 hash-pinned under `~/.config/mise-browser/script-deps/` at install time.
* `@resource`: Declares named HTTP/HTTPS assets (`@resource name url`) cached locally with SHA-256 integrity verification and exposed via `GM_getResourceText` / `GM_getResourceURL`.
* `@noframes`: Marks the script as top-level frame only.
* `@updateURL` / `@downloadURL`: Enables explicit, user-triggered update checks with a line-diff preview inside the Manager Overlay.
* `@run-at`: Determines execution timing (`document-start` injected on `did-navigate` before `dom-ready`, `document-end` on `dom-ready`, and `document-idle` deferred after `dom-ready`).

If no `@match` or `@include` is supplied, the script fails closed and does not execute on any website.

### Execution Lifecycle & Scope

1. **Multi-Phase Execution (`@run-at` Timing)**:
   Scripts with `@run-at document-start` inject on `did-navigate` prior to `dom-ready`, whilst `document-end` scripts execute on `dom-ready` and `document-idle` scripts are scheduled after `dom-ready`.

2. **Top-Level Window Scope**:
   User scripts run exclusively within the top-level page window context. Scripts do not inject into child `<iframe>` elements or nested subframes.

3. **Script Execution De-duplication**:
   To prevent scripts from executing multiple times on the same page during rapid redirects, fast re-renders, or racing navigation events, Mise enforces three distinct protection layers:
   * **Navigation Epoch Tracking**: Awaited IPC script queries are validated against a monotonic navigation counter. If the page navigates away before the disk query completes, stale results are discarded immediately.
   * **Per-Webview Script ID Registry**: Injected script identifiers are tracked on the webview instance for the lifetime of the active navigation epoch.
   * **In-Page Execution Guards**: A non-enumerable registry on the guest window prevents duplicate execution of the same userscript wrapper within the active document lifecycle.

4. **Ephemeral Bridge Tokens & Sender Origin Binding**:
   Each injected script receives a temporary authorisation token generated by the main process:
   * **Idle Expiry & Eviction**: Tokens enforce a 6-hour idle timeout and a capacity ceiling of 2,000 tokens to prevent unbounded memory growth.
   * **Strict Sender Binding**: On initial invocation, tokens bind to the caller `webContents` and enforce exact origin matching (scheme, host, and port) alongside main-frame checks (`senderFrame === webContents.mainFrame`). Invocations with null or detached frames are rejected unconditionally.
   * **Lifecycle Revocation**: Tokens are automatically revoked when the webview navigates (`did-navigate`) or when the frame is destroyed.
   * **Dedicated Style Queries**: CSS style queries use a separate `get-user-styles-for-url` channel to prevent unnecessary token generation for style matches.
   * **Main-World Registry Protection**: GM bridge helper functions are captured in a closed scope at wrapper initialisation to guard against prototype manipulation or registry tampering by page scripts.

5. **UserScript & UserStyle Pre-Flight Auditing (Mise Sentinel)**:
   Before third-party `.user.js` or `.user.css` files execute, Mise Sentinel runs a local static audit: `auditUserScript` (`SENTINEL-US-001` to `US-003`) inspects scripts for cookie/storage exfiltration, wildcard `@connect *` paired with `eval`/`Function`, or wildcard `@match` rules injecting remote `<script>` elements; `auditUserStyle` (`SENTINEL-CSS-001` to `CSS-005`) inspects stylesheets for attribute-selector or `@font-face` `unicode-range` exfiltration, remote `@import` loads, legacy script/HTML injection (`javascript:`, `expression()`, `-moz-binding`, `behavior:`, `data:text/html`), external `url(...)` beacons (active even in `Private` workspaces), and high-`z-index` full-viewport fixed overlays with injected `content:` text. See [DevShield & Supply-Chain Defence](/guide/sentinel-devshield) for details.

---

## Supported Userscript APIs (`GM_*` and `GM.*`)

Mise includes a minimal, secure API shim for popular Greasemonkey and Tampermonkey scripts without needing an extension runtime:

| API | Type | Description |
| :--- | :--- | :--- |
| `GM_xmlhttpRequest(details)` | Network | Cross-origin HTTP request proxied via main process, bypassing webpage CORS. |
| `GM_getValue(key, default)` | Storage | Synchronously reads a stored value from the script's local JSON database. |
| `GM_setValue(key, value)` | Storage | Updates in-memory store immediately and persists to disk in the background. |
| `GM_deleteValue(key)` | Storage | Deletes a stored key from the script's JSON storage file. |
| `GM_listValues()` | Storage | Returns an array of all keys stored for the current script. |
| `GM_addStyle(css)` | DOM | Appends a `<style>` element containing custom CSS to the active document. |
| `GM_registerMenuCommand(name, fn)` | UI | Registers an action callback. |
| `GM_unregisterMenuCommand(id)` | UI | Unregisters a previously added menu action. |
| `GM_setClipboard(text)` | Clipboard | Writes plain text to the system clipboard. |
| `GM_log(...args)` | Debugging | Outputs formatted log entries with script name prefix to DevTools. |
| `GM_openInTab(url)` | Window | Opens a target URL in a new window or tab. |
| `GM_notification(text, title)` | System | Displays a desktop notification. |
| `GM_info` | Metadata | Provides script metadata, version, and execution environment details. |
| `unsafeWindow` | Window | Direct reference to the page window object. |
| `GM.*` (GM4 Promise API) | Promises | Promise-based counterparts (`GM.xmlHttpRequest`, `GM.getValue`, etc.). |

### Cross-Origin Requests (`GM_xmlhttpRequest`)

Standard `fetch()` inside a webpage cannot access third-party endpoints because of browser CORS restrictions. Mise routes `GM_xmlhttpRequest` requests through the privileged main process with strict security boundaries:

* **`@connect` Host Restriction**: Scripts must declare permitted network destinations via `@connect <host>`. A declared root domain covers its subdomains (e.g. `@connect github.com` allows `api.github.com`), while same-origin requests back to the host webpage are always permitted implicitly.
* **SSRF Protection**: To prevent Server-Side Request Forgery against private network infrastructure, requests targeting loopback addresses (`127.0.0.0/8`, `::1`, `localhost`), internal subnets (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local metadata endpoints (`169.254.0.0/16`, `fe80::/10`), unique local IPv6 (`fc00::/7`), carrier-grade NAT (`100.64.0.0/10`), benchmark subnets (`198.18.0.0/15`), documentation ranges (`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`, `2001:db8::/32`), multicast (`224.0.0.0/4`, `ff00::/8`), reserved blocks (`240.0.0.0/4`), IPv6 discard (`100::/64`), and IPv4-mapped or IPv4-translated ranges (`64:ff9b::/96`, `::ffff:0:0/96`) are unconditionally blocked.
* **DNS Resolution Check & IP Pinning**: Target hostnames are resolved before dispatching requests to prevent DNS rebinding attacks from routing requests to internal private IP addresses. Sockets are pinned directly to the validated IP to eliminate time-of-check race conditions.
* **Redirect Validation**: Every HTTP redirect hop is validated against `@connect` and SSRF rules before following.

```javascript
GM_xmlhttpRequest({
    method: 'GET',
    url: 'https://api.github.com/repos/rakosn1cek/mise-browser/releases/latest',
    headers: {
        'Accept': 'application/vnd.github.v3+json'
    },
    onload: function(response) {
        const data = JSON.parse(response.responseText);
        console.log('Latest Mise release:', data.tag_name);
    },
    onerror: function(err) {
        console.error('Failed to query release info:', err);
    }
});
```

### Isolated Per-Script Storage

Values saved with `GM_setValue` and retrieved via `GM_getValue` are stored in isolated JSON files under `~/.config/mise-browser/script-storage/`:

```javascript
// Check stored user preference with fallback default
const viewMode = GM_getValue('view_mode', 'compact');

// Save updated preference
GM_setValue('view_mode', 'expanded');
```

#### Storage Hardening & Prototype Pollution Defence
To ensure untrusted page scripts cannot compromise runtime integrity, the storage mechanism enforces multiple protection layers:
* **Null-Prototype Storage Dictionaries**: In-memory script storage stores are initialised using `Object.create(null)` rather than plain object literals, eliminating inherited `Object.prototype` properties.
* **Storage Key Validation**: All keys passed to `GM_setValue`, `GM_getValue`, and `GM_deleteValue` are validated against strict security rules. Dangerous property names such as `__proto__`, `constructor`, and `prototype` are rejected immediately.
* **Storage Quotas & Value Limits**: To protect against memory saturation and disk exhaustion, `GM_setValue` enforces limits of 1 MB per value, 1,000 keys per script, and a 5 MB total storage cap per script store. Operations violating these bounds are rolled back.
* **Atomic Persistence & Corrupt Store Recovery**: Storage files are written using atomic file swaps with restrictive `0600` permissions. If a corrupt JSON payload is encountered, Mise automatically preserves it as a `.corrupt` backup and initialises a fresh store (`readJsonFileOrBackup`).
* **Debounced Disk Writes**: Storage flushes are debounced by 500 ms per script to minimise disk wear, with pending operations guaranteed to flush cleanly when the application terminates.
* **Sanitised Disk Persistence**: Stored dictionaries are filtered and sanitised before serialisation to disk, preventing prototype-polluting payloads from persisting across browser restarts.

***

## Writing User Styles (`.user.css`)

Styles can be authored using either modern UserStyle metadata or classic `@-moz-document` syntax.

### UserStyle Header Format

```css
/* ==UserStyle==
@name           Wikipedia Clean Dark
@match          https://*.wikipedia.org/*
==/UserStyle== */

body {
    background-color: #1a1b26 !important;
    color: #c0caf5 !important;
}
```

### Stylus / `@-moz-document` Format

Mise parses domain and prefix conditions natively, making userstyles from repositories like userstyles.world work out of the box:

```css
@-moz-document domain("reddit.com"), domain("old.reddit.com") {
    .side {
        display: none !important;
    }
}
```

---

## User Scripts & Styles Manager

* Open **Preferences -> User Scripts & Styles** (via the sidebar gear button or `?`), run **Manage User Scripts and Styles** in the Command Palette (**Ctrl + P**), or click the active script/style count badge in `#StatusBar`.
* **Toggle, Edit & Delete**: Enable or disable scripts and styles without renaming files on disk, set per-workspace overrides (keeping script execution disabled in the `Private` profile whilst preserving styles), open files in your external editor, or delete items cleanly.
* **Create, Import & Review-Before-Install**: Create starter `.user.js` or `.user.css` files directly in the overlay, import local files, or click `.user.js`/`.user.css` web links to inspect `@match`, `@exclude`, `@grant`, `@connect`, Mise Sentinel audit verdicts for both scripts and styles (with a scrollable breakdown of all flagged findings, severity levels, line numbers, plain-language explanations, and install recommendations), and source previews before writing anything to disk.
* **One-Click Inspect Audit for Installed Items**: Click the shield button, click any Sentinel verdict badge, or press `i` on any already-installed script or style to open a read-only audit and source preview without leaving the manager.
* **Command Palette Integration (`GM_registerMenuCommand`)**: Menu commands registered by active scripts on the current tab appear directly inside the Command Palette (**Ctrl + P**) under **User Script Commands**.
* **Manual Updates**: Scripts declaring `@updateURL` or `@downloadURL` expose an explicit **Check Update** button showing a line-diff review before overwriting the local file.

<figure>
  <video class="mise-demo-video" controls muted playsinline preload="metadata" poster="/videos/sentinel-userscript-audit-poster.jpg">
    <source src="/videos/sentinel-userscript-audit.mp4" type="video/mp4">
    Your browser does not support embedded MP4 video playback.
  </video>
  <figcaption class="mise-demo-caption">
    Pasting a test <code>.user.js</code> script into the Native User Scripts &amp; Styles Manager and inspecting Mise Sentinel's local AST audit findings before installation.
  </figcaption>
</figure>

---

## Live Reloading

* When you save changes to any file in `~/.config/mise-browser/styles/`, Mise reloads the stylesheet and hot-swaps the CSS in active tabs immediately.
* When you modify files in `~/.config/mise-browser/scripts/`, the updated JavaScript is parsed and staged for execution on the next page navigation.
* Run **Reload User Scripts and Styles** in the Command Palette (**Ctrl + P**) at any time to force an immediate disk re-scan.

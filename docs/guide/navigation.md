# Mouse-Free Navigation

Mise Browser is built around a keyboard-driven workflow, enabling efficient navigation of complex web pages without reaching for a pointing device.

---

## Link Hints Overlay (`Ctrl + F`)

Link Hints allow you to click any link, button, or input field on a web page using short letter combinations:

1. Press **Ctrl + F** to trigger the hint labels.
2. Mise injects two-letter tags over every clickable element on the page, using an ergonomic left-hand home-cluster layout: `q, w, e, a, s, d, z, x, c, r, f, v`.
3. Type the two letters corresponding to your target element:
   - Links navigate immediately.
   - Text inputs and search bars automatically receive focus for immediate typing.
4. Press **Escape** or press **Ctrl + F** again to dismiss hints without clicking.

The link hinter script is injected directly upon guest page readiness and operates independently of tab indexing, ensuring transferred, restored, and background tabs always receive link hinting capabilities. While hints are active, the status bar mode badge reflects **HINTS** mode live.

---

## Ephemeral Tab Peek ("Glance")

Mise features a floating, non-modal link preview window ("Glance") inspired by the preview workflows in Zen and Arc, engineered with zero background memory residue when closed:

1. **Triggering Glance**:
   - **Shift + Click**: Hold `Shift` and click any hyperlink on a webpage to preview it immediately.
   - **Vim Hint Sequence (`gh`)**: Press `g` followed by `h` within 500ms in NORMAL mode (or press `Ctrl + G`) to display purple link hints (`#bb9af7`). Typing a hint code opens the target link in the Glance window.
2. **Floating Mini Browser**:
   - Opens as a movable, resizable floating window inside Mise, keeping the underlying page interactive and persisting across tab switches.
   - Drag the header to move it, drag the bottom-right grip to resize it, or double-click the header (or use the header buttons) to **Minimise** to a slim bottom-right pill or **Maximise** to the content area. Clicking the minimised pill restores Glance, and media continues playing whilst minimised.
   - Includes **Back**, **Forward**, and **Reload** controls, and remembers its open state (for non-private workspaces), mode, and last size/position across restarts (whilst private previews never persist to disk).
   - Runs in the current workspace container partition, sharing authentication state without leaking session data.
3. **Dismissal & Isolation**:
   - Pressing **Escape** in the main page leaves Glance open; pressing **Escape** whilst Glance is focused, clicking the close button, or switching across the **Private** workspace boundary unmounts the preview frame immediately.
   - Invokes guest webview destruction to halt all media, abort event listeners, and detach DOM nodes completely, releasing memory back to the operating system.
   - Keyboard focus returns directly to the underlying page without intermediate clicks.
4. **Promotion to Permanent Tab**:
   - Press **Ctrl + Enter** (when Glance is focused) or click **Open in Tab** to convert the preview into a permanent tab within your active workspace.

---

## Zen Bento New Tab Deck (`Ctrl + T` / `t`)

Opening a new tab via **Ctrl + T** (or **t** in NORMAL mode) loads the offline Zen Bento New Tab Deck (`assets/newtab.html`), designed with zero external network requests and full Tokyo Night dark/light theme parity:

- **Workspace Hero & Omni-Jump Input**: Displays the active workspace glyph and title above a central jump bar. Submitting a query navigates directly, typing `/` opens the Command Palette, and pressing **ArrowDown** or **Tab** hands focus off to the bottom status bar autocomplete.
- **Workspace Context Telemetry**: Shows live container partition status, sleeping tab count, estimated memory saved, and cookie isolation state.
- **Quick Actions & Keyboard Powers**: Provides clickable shortcuts for Notes (`Ctrl+N`), Split View (`Ctrl+Shift+S`), Bookmarks (`Ctrl+Shift+B`), and Workspace Dashboard (`Ctrl+Shift+W`), alongside platform-aware keycaps (`⌘`/`⌥`/`⇧` on macOS and `Ctrl`/`Alt`/`Shift` on Linux and Windows).
- **Search Bangs & Calculator Prefixes**: Offers instant click-to-prefill pills for `@ddg`, `@gh`, `@arch`, `@w`, and inline calculations (`=`).

---

## Status Bar Address Bar (`Ctrl + L` / `o`)

Press **Ctrl + L** or **o** at any time to focus the centered address bar fixed in the bottom status bar:

- **Direct Navigation**: Type any full or partial URL and press **Enter**. Upon navigation, keyboard focus immediately returns to the guest webview so Vim normal mode shortcuts (`f`, `j`, `k`, `r`, etc.) are active immediately without requiring a manual mouse click.
- **Live Search Autocomplete**: As you type, Mise queries your browsing history and active bookmarks live. Use the **Up** and **Down** arrow keys to select a suggestion and press **Enter**. Suggestions expand smoothly upwards above the status bar.
- **Direct Calculator**: Type any arithmetic expression (e.g. `240 * 1.2`, `15% of 200`, `sqrt(144)`) to compute the answer live in the upward dropdown menu. Press **Enter** to copy the answer to your clipboard, or press the **Down Arrow** or **Tab** to put the result into the address bar and continue calculating.
- **DuckDuckGo Bangs**: Type any DuckDuckGo bang (e.g. `!w Arch Linux`, `!gh MiseBrowser`, `!yt ambient`) to route directly to thousands of external search destinations.
- **Workspace Switching**: Type `ws` followed by a workspace name (e.g. `ws work`) to switch workspaces instantly from the address bar.
- **Terminal Execution Handshake**: Type terminal commands directly (e.g. `pacman -Syu`, `btop`, `git status`) or with explicit prefixes (`$`, `>`, `:sh`, `term`). High-risk system calls (`sudo`, `curl`, `wget`) and script files (`.sh`, `.py`, etc.) are sanitised against pastejacking, staged cleanly onto your clipboard (replacing the legacy `oversight` auto-prefix as Mise transitions to native **Mise Sentinel**), and an external terminal is spawned for deliberate pasting.
- **Local File Containment**: Entering local file paths (starting with `/` or `file://`) is strictly restricted to valid PDF documents, automatically mediating them through the offline PDF viewer. Navigation to arbitrary local file paths is blocked with a status bar alert to protect system security.
- **Site Certificate Inspection (`Ctrl + Shift + K`)**: The wide address bar stays clean and uncluttered; click the connection security badge (`HTTPS`, `LOCAL TLS`, `TLS EXCEPTION`, `HTTP`) on the right side of the status bar or press **Ctrl + Shift + K** to inspect the site's X.509 certificate, issuer chain, and live TLS state.
- Press **Escape** to blur the address bar, dismiss suggestions, and return focus directly to the active web page.

---

## DuckDuckGo Bang Redirection

![DuckDuckGo Bangs and Address Bar Calculator](/screenshots/preferences-5.webp)

Mise supports over 13,500 DuckDuckGo bangs directly from the status bar address bar. Bangs route queries directly to the target website:

* `!w Arch Linux`: Redirects directly to the Arch Linux article on Wikipedia.
* `!gh MiseBrowser`: Redirects directly to GitHub repository search.
* `!yt lo-fi`: Redirects directly to YouTube video search.
* `!a NetworkManager`: Redirects directly to the ArchWiki page.
* `!so promises`: Redirects directly to Stack Overflow.

Popular bangs display rich destination badges in the autocomplete dropdown. You can place the bang at the beginning or end of your query (e.g. `!w Arch Linux` or `Arch Linux !w`).

---

## Custom Search Aliases & Shorthand Bangs

In addition to DuckDuckGo bangs, Mise includes native search engine prefixes that execute instantly without redirect delays. Prefix any query with an alias in the status bar address bar (**Ctrl + L** or **o**):

* `g <query>`: Google
* `ddg <query>`: DuckDuckGo
* `yt <query>`: YouTube
* `gh <query>`: GitHub
* `a <query>`: ArchWiki
* `aur <query>`: Arch User Repository
* `pkg <query>`: Arch Linux Packages
* `so <query>`: Stack Overflow
* `r <query>`: Reddit
* `sp <query>`: Startpage
* `b <query>`: Brave Search
* `k <query>`: Kagi
* `bi <query>`: Bing
* `ya <query>`: Yandex

### User-Customised Search Engines
You can add your own search engines or override existing shortcuts directly in Preferences (**Ctrl + H**) or inside `~/.config/mise-browser/config.json`:

```json
"custom_search_aliases": {
    "aur": "https://aur.archlinux.org/packages?K=%s",
    "nix": "https://search.nixos.org/packages?query=%s",
    "mdn": "https://developer.mozilla.org/en-US/search?q=%s"
}
```

Any custom alias is recognised immediately in the address bar and displays an interactive suggestion badge in the autocomplete dropdown.

---

## Live Address Bar Calculator

The address bar includes a built-in mathematical expression evaluator that runs completely locally without external network requests:

* **Basic Arithmetic**: `240 * 1.2`, `(100 + 25) / 5`, `150 - 45`
* **Powers & Roots**: `2^10`, `sqrt(144)`, `cbrt(27)`
* **Percentages**: `15% of 200`, `25% * 80`
* **Trigonometry & Logarithms**: `sin(0)`, `cos(pi)`, `log2(256)`, `log10(1000)`
* **Constants**: `pi`, `e`

Selecting the calculator result copies the computed value to your system clipboard and displays a status bar confirmation.

---

## Search Engine Aliases

When typing queries into the address bar, prepend shorthand prefixes to route searches directly to specific services:

| Shorthand Alias | Search Destination | Example Query |
| :--- | :--- | :--- |
| `g <query>` | Google Search | `g linux kernel archives` |
| `ddg <query>` | DuckDuckGo | `ddg rust async tutorial` |
| `a <query>` | Arch Linux Wiki | `a hyprland config` |
| `pkg <query>` | Arch Linux Package Search | `pkg neovim` |
| `gh <query>` | GitHub Repository Search | `gh electron` |
| `yt <query>` | YouTube Search | `yt ambient coding music` |
| `r <query>` | Reddit Search | `r archlinux` |
| `so <query>` | StackOverflow | `so javascript closures` |
| `sp <query>` | Startpage Search | `sp private search` |
| `b <query>` | Brave Search | `b web standards` |
| `k <query>` | Kagi Search | `k technical docs` |
| `bi <query>` | Bing Search | `bi arch linux` |
| `ya <query>` | Yandex Search | `ya tokyo night` |

If no alias is entered, Mise uses your configured default search engine set in Preferences.

***

## Auto-Collapsing Vertical Sidebar (36px Strip)

To dedicate maximum horizontal screen real estate to web content, Mise features an auto-collapsible vertical sidebar:

* **Compact 36px Strip**: In its default collapsed state, the sidebar shrinks to a 36px icon bar displaying only your custom workspace glyph badge (tinted in your container's custom accent colour) and crisp tab favicons. Instant peripheral visual identity ensures you always know which container is active.
* **Smooth Flyout on Hover**: Moving your mouse pointer over the 36px strip smoothly expands the sidebar to 260px as an overlay flyout with drop shadow. Because this expands as an overlay, the active webview never resizes, preventing GPU lag and page reflows on fanless hardware.
* **Shortcut Expansion**: Press **Ctrl + Shift + Z** to toggle sidebar expansion, or press **Ctrl + S** to focus the sidebar and expand it immediately for arrow-key navigation. Pressing **Escape** or **Ctrl + W** collapses the sidebar smoothly back to the 36px strip.
* **Pinning**: Click the pin icon button at the bottom of the sidebar, toggle **Auto-Collapse Sidebar** in Preferences (**Ctrl + H**), or run **Pin / Unpin Sidebar** in the Command Palette to pin the sidebar permanently open at 260px.

***

## Sidebar and Webview Focus Management

Mise maintains clean separation between sidebar navigation and active web page interaction:

- **Ctrl + S**: Shifts keyboard focus to the vertical tab sidebar, smoothly expanding it. Use the **Up** and **Down** arrow keys (or `j` / `k`) to cycle through open tabs, and press **Enter** to switch to the highlighted tab.
- **Ctrl + W**: Shifts keyboard focus directly into the active webview, automatically collapsing the sidebar back to the 36px strip.
- **Ctrl + X**: Closes the currently active tab.
- **Ctrl + R**: Reloads the active tab.

***

## Modal Navigation Engine

Mise Browser provides a Vim-inspired modal navigation engine that frees you from chorded modifiers during routine web browsing. The engine distinguishes between four primary operational states reflected in the status bar mode badge:

1. **NORMAL Mode**: The default state. Home-row keys control page scrolling and browser actions without requiring Ctrl or Alt chords.
2. **INSERT Mode**: Automatically entered whenever you click or focus a text input, search box, or content-editable field (or press `i` explicitly). Keystrokes pass directly into the field. Pressing **Escape** blurs the field and immediately returns to **NORMAL** mode.
3. **PASSTHROUGH Mode**: Designed for rich web applications like Google Docs, sheets, design suites, and cloud terminals. In passthrough mode, all keystrokes pass directly to the guest web application without browser interception. Toggle passthrough mode at any time using **Shift + Escape** or by clicking the mode badge in the status bar.
4. **HINTS Mode**: Automatically active while link hints are displayed over the page (`Ctrl + F` or `f` in NORMAL mode). The status bar indicator synchronises live via guest DOM mutation monitoring, returning to NORMAL mode upon hint selection or dismissal.

### NORMAL Mode Keymap

| Key | Action | Description |
| :--- | :--- | :--- |
| `j` | Scroll Down | Scroll down by 80px |
| `k` | Scroll Up | Scroll up by 80px |
| `d` | Dark Reader | Toggles high-contrast dark theme on active tab |
| `u` | Half Page Up | Scroll up by half the viewport height |
| `h` | Scroll Left | Scroll left by 80px |
| `l` | Scroll Right | Scroll right by 80px |
| `gg` | Jump to Top | Jump to top of page |
| `G` | Jump to Bottom | Jump to bottom of page |
| `t` | New Tab | Opens a new tab with the offline Zen Bento New Tab Deck |
| `x` | Close Tab | Closes the current active tab |
| `o` | Address Bar | Focuses centered status bar address bar |
| `r` | Reload | Reloads active tab |
| `R` | Force Reload | Reloads active tab ignoring cache |
| `H` | History Back | Navigates back in page history |
| `L` | History Forward | Navigates forward in page history |
| `/` | Find in Page | Opens the in-page search bar |
| `n` | Find Next Match | Jumps to next search match in page |
| `N` | Find Previous Match | Jumps to previous search match in page |
| `f` | Link Hints | Injects two-letter hint tags over clickable links |
| `e` | Reader View | Toggles native distraction-free reader view |
| `m` | Mute Tab | Mutes or unmutes audio output on active tab |
| `M` | Global Mute | Mutes or unmutes audio across all tabs |
| `p` | Pin Tab | Toggles pinned status on active tab |
| `w` | Dashboard | Opens the Workspace Dashboard tree |
| `s` | Focus Sidebar | Moves focus to vertical sidebar tab list |
| `y` | Yank URL | Copies current URL to clipboard with status bar feedback |
| `i` | Insert Mode | Explicitly enters INSERT mode |
| `Shift + Escape` | Passthrough Mode | Toggles PASSTHROUGH mode on or off |

***

## Pinned Tabs & Accidental Closure Guard

Keep vital dashboards, communications, and media tabs protected from accidental closure and easily accessible:

* **Instant Pinning**: Press **F4** (or press **p** in NORMAL mode, or click the pin icon in the tab item) to pin or unpin any tab.
* **Top-Anchored Priority**: Pinned tabs are neatly grouped and anchored at the very top of the active workspace tab list, marked with a distinctive golden pin dot badge.
* **Accidental Closure Guard**: If you press **Ctrl + X** while viewing a pinned tab, Mise blocks closure and displays a status bar warning reminding you that the tab is pinned. This prevents losing ongoing research, active streams, or draft forms.
* **Persistent Pinning**: Pinned tab states persist in `~/.config/mise-browser/session.json` across reboots and window reloads.

***

## Workspace Badges, Tab Jumping & Favicons

* **Direct Tab Jumping**: Focus the sidebar (**Ctrl + Tab** or **s**) and press **1** through **9** to jump directly to any numbered tab without waking intermediate tabs into memory.
* **Dynamic Tab Number Badges**: Small index badges (`1` to `9`) appear over tab favicons whenever the sidebar has keyboard focus or the `Ctrl` key is held, showing the exact number to jump to.
* **Non-Disruptive Sidebar Cursor Navigation**: Moving with **j** / **k** or **Down** / **Up** moves the cursor highlight across tabs without waking sleeping tabs into memory. Press **Enter**, **Space**, or **l** / **Right** to activate the highlighted tab.
* **Workspace Badges**: The top of the strip displays a compact letter or number badge for the current workspace (such as `W1` or `P`). Clicking the workspace badge opens the Workspace Dashboard (**Ctrl + Shift + W**).
* **Favicons & Indicators**: Each tab renders its website favicon with smart local and remote caching. Sleeping tabs display a subtle moon indicator, while tabs playing audio render a green audio badge.

***

## Dual Split View (1x2 Side by Side and Stacked)

For comparing documentation, pull requests, or research sources without tiling window manager complexity, Mise includes a built-in dual split view:

* **Instant Comparison**: Press **Ctrl + Shift + S** (or click the column icon in the sidebar) to split the viewport into two 50% columns side by side.
* **Orientation Toggle**: Right-click the split icon button or execute **Cycle Split View Orientation** in the Command Palette to switch between side by side (vertical columns) and stacked (horizontal rows).
* **Focus Switching**: Press **Ctrl + O** to switch keyboard focus between Pane 1 and Pane 2. The active pane displays an accent focus ring, and its matching sidebar tab is highlighted with a numbered badge (1 or 2).
* **Pane Swapping**: Press **Ctrl + \** to swap the positions of the two open split panes instantly.
* **Context Menu Link Routing**: Right-click any hyperlink on a page and select **Open Link in Split View** to open or send that link directly into the adjacent comparison pane.
* **Tab Assignment**: Clicking any tab in the sidebar while in split mode routes that page into whichever pane currently holds active focus.
* **Hibernation Exemption**: Both visible split panes are automatically protected from background tab sleep while displayed on screen.

***

## Native Reader View (`F9` / `e`)

Mise includes an in-engine DOM distiller powered by Mozilla Readability to strip ads, sidebars, cookie banners, and visual clutter from articles:

* **Instant Distillation**: Press **F9** or press **e** in NORMAL mode to extract the core article, byline, and imagery into a clean reading format.
* **Isolated Shadow DOM**: The reader view is rendered inside an isolated Shadow DOM container over the active document. Closing Reader View (via **Escape**, **F9**, or the close icon) restores the original web page instantly without reloading or discarding form inputs.
* **Custom Typography and Themes**: A floating controls pill at the top-right corner allows adjusting:
  * **Themes**: Dark (Tokyo Night), Sepia (Warm Paper), and Light.
  * **Font Families**: Modern Sans-serif, Classic Serif, or Clean Monospace.
  * **Font Size**: Adjustable scale between 14px and 28px.
  * **Reading Width**: Narrow (620px), Medium (760px), or Wide (940px).
* **Reading Metrics**: Header estimates word count and reading time based on typical reading velocity.

***

## Native Downloads Shelf (`Ctrl + Shift + D`)

Manage ongoing and completed file downloads directly within the application without leaving your active tab:

* **Download Shelf Toggle**: Press **Ctrl + Shift + D** to display or hide the bottom downloads drawer.
* **Live Progress & Speed**: Displays active transfers, download velocity, percentage completion, and elapsed time with visual progress indicators.
* **Tracked Path Containment**: Opening or revealing downloads via IPC handlers (`open-download`, `reveal-download`) is strictly restricted to canonical realpaths of tracked active and recent downloads. Untracked or arbitrary renderer-supplied paths are rejected.
* **Dangerous Extension Safeguards**: Downloaded files matching dangerous executable or script extensions (`.exe`, `.msi`, `.bat`, `.cmd`, `.com`, `.scr`, `.ps1`, `.vbs`, `.js`, `.jse`, `.wsf`, `.lnk`, `.jar`, `.sh`, `.run`, `.appimage`, `.desktop`, `.command`, `.app`, `.dmg`, `.pkg`, `.deb`, `.rpm`) are identified case-insensitively. Opening a dangerous file automatically diverts from direct execution to revealing the file safely inside the system file manager.
* **Non-Blocking File Manager Integration**: File manager discovery and revelation utilise asynchronous, non-blocking execution with timeouts over D-Bus (`org.freedesktop.FileManager1`) and XDG desktop configurations, ensuring the browser UI never freezes during disk or process operations.

***

## In-Page Search & Match Navigation (`Ctrl + Shift + F` / `/`)

Find text across active web content with instant matching and Vim-style navigation:

* **Instant Search Activation**: Press **Ctrl + Shift + F** or press **/** in NORMAL mode to display the floating Tokyo Night search bar (`#FindBarOverlay`).
* **Live Match Counter**: Displays real-time match statistics as you type (such as `4 of 21 matches`, `1 of 1 match`, or `0 matches` with high-contrast alert styling when no matches are found). Chromium natively highlights all match positions along the vertical scrollbar track.
* **Automatic Vim SmartCase**: Adopts standard Vim search behaviour. Searching with an all-lowercase query performs case-insensitive matching; typing any uppercase character automatically engages case-sensitive matching.
* **Case Sensitivity Toggle (`Aa`)**: Click the `Aa` button or navigate to it via keyboard to manually toggle case matching, with an illuminated accent border reflecting active status.
* **Fluid Keyboard Navigation & Focus Handoff**:
  * Type a search query and press **Enter** to confirm. Keyboard focus immediately returns to the active webview, enabling single-key cycling with **n** (next match) and **N** (previous match) in NORMAL mode without touching the mouse.
  * Use **Tab** to cycle keyboard focus through overlay controls within a circular trap: Search Input -> Case Toggle (`Aa`) -> Previous Match (`Chevron Up`) -> Next Match (`Chevron Down`) -> Close (`X`) -> back to Search Input.
  * Pressing **Enter** or **Space** while focused on any navigation button triggers the action and returns focus directly to the webview.
  * Pressing **n** or **N** while focused on overlay buttons drops focus back to the webview and jumps to the next or previous match.
  * Press **Escape** from the search input, overlay buttons, or the webview to dismiss the search bar and clear highlight markers.

***

## Low-Resource Media Offload (YouTube in mpv)

Offload video streams directly to native `mpv` player with `yt-dlp` stream extraction:

* **Hardware Video Acceleration**: Bypasses heavy Chromium video decoding threads in favour of lightweight, native hardware acceleration (VA-API and VDPAU on Linux), saving substantial CPU cycles and resident memory on fanless hardware.
* **Instant Keyboard Offload**: Press **Ctrl + Shift + Y** while viewing any YouTube video (`/watch`, `/shorts`, `/live`) or supported media stream to launch mpv immediately.
* **Status Bar Quick Action**: Whenever an active tab is displaying a supported video URL, a blue **MPV** badge appears in the bottom status bar for one-click offloading. Non-video pages (such as YouTube home feeds, channel profiles, or search results) suppress the badge automatically.
* **Context Menu Actions (Link vs Page)**:
  * **Play Link in mpv**: Right-click any video link or thumbnail on feeds, homepages, subscriptions, or search results to stream that video directly in mpv without having to load or open the video page in the browser first.
  * **Play Page in mpv**: When currently viewing an active video page in a tab, right-click anywhere on the page to offload the active video stream into mpv. Non-video pages (such as the YouTube homepage or search listings) omit this option to prevent mpv from failing on unplayable feed markup.
* **Automatic Tab Pausing**: When enabled in Preferences under **External Tools**, Mise automatically pauses HTML5 video in the active browser tab when launching mpv to eliminate dual playback and reclaim system resources.

***

## Send to Mobile (Zero-Cloud QR Code)

Transfer URLs directly to mobile devices without cloud relays, accounts, or telemetry:

* **Zero-Cloud Generation**: Generates pure vanilla ISO/IEC 18004 SVG QR codes entirely within local JavaScript. URLs are encoded directly on your machine without contacting remote QR APIs or telemetry servers.
* **Instant Activation**: Press **Ctrl + Shift + M** (or click the **QR** pill in the status bar) to display the QR code modal for the active web page.
* **Quick Dismissal**: Press **Escape** or click the close icon to dismiss the modal and immediately restore focus to the active tab.

***

## Webview Zoom Controls

Scale web content smoothly whilst preserving layout stability:

* **Granular Zoom Scaling**: Press **Ctrl + =** (or hold **Ctrl** whilst rolling the mouse wheel up) to zoom in, scaling content upwards across preset steps up to 500%.
* **Zoom Out**: Press **Ctrl + -** (or hold **Ctrl** whilst rolling the mouse wheel down) to zoom out down to 25%.
* **Zoom Reset**: Press **Ctrl + 0** to restore content magnification to default 100%.
* **Status Feedback**: Each zoom level adjustment displays a non-intrusive status toast confirming the active magnification factor.

***

## Task Manager & Tab Resource Inspector (`Ctrl + Shift + T`)

Inspect real-time CPU and memory consumption per tab using kernel-level Linux accounting:

* **Precise Linux Accounting**: Reads `/proc/[pid]/smaps_rollup` (cached between refreshes unless RSS shifts or a manual refresh is requested) to calculate exact physical memory metrics: Proportional Set Size (PSS), Resident Set Size (RSS), and Unique Set Size (USS), eliminating shared library double-counting, whilst deriving per-process CPU usage from `/proc/[pid]/stat` tick deltas.
* **System-Normalised CPU Scaling**: CPU utilisation is normalised to 100% total system capacity across all available CPU cores, matching the standard scaling used by `btop`, Chrome Task Manager, and desktop system monitors.
* **Dual PSS and RSS Memory Visibility**: Displays both true proportional physical RAM (PSS) and resident heap size (RSS), reconciling internal metrics directly with terminal monitors like `btop`.
* **Full Browser Infrastructure Visibility**: Displays core browser processes (Browser Main, GPU Compositor, Mise Interface), individual Chromium utility services (Network, Storage, Audio, Data Decoder), and site-isolated subframe or worker renderers alongside webview tabs, ensuring every megabyte and CPU tick reported in summary cards is accurately labelled and accounted for in the table.
* **Low-Overhead Live Updates**: Patches CPU, memory, and selection cells in place without rebuilding unchanged rows, eliminates synchronous guest webview IPC calls during polling, and applies backdrop blur only when overlay translucency is enabled.
* **Workspace Storage & Cache Partitions (`s`)**: Displays aggregate disk cache consumption in the sixth **Disk Cache** summary card and provides a collapsible **Workspace Storage & Cache Partitions** drawer (toggleable via **s** or click) showing per-workspace HTTP/V8/shader cache footprints, cookie counts, volatile `In-memory` status for Private browsing, and an on-demand **Purge Cache** button to reclaim disk space without closing open tabs. Queries are throttled with a 15-second TTL during live polling and refreshed immediately on overlay open or manual refresh (**r**).
* **Instant Overlay Access**: Press **Ctrl + Shift + T** to open the Task Manager overlay.
* **Per-Tab & Multi-Workspace Visibility**: Lists every open tab grouped across workspaces, displaying process ID (PID), live CPU percentage, and physical RAM footprint.
* **Surgical Process Management**: Terminate unneeded or runaway tabs directly from the overlay, or trigger instant tab hibernation to release system memory.
* **Keyboard Sorting & Filter Chips**: Filter tabs by category (All, Active, Sleeping, Background) or sort by CPU, PSS, or workspace order using arrow keys and hotkeys.

***

## Kinetic Smooth Scrolling

Customise page scrolling dynamics for touchpads and precision mice:

* **Toggle in Preferences**: Enable or disable kinetic smooth scrolling under Preferences (**Ctrl + H**) -> **Performance & Engine**.
* **Engine Flag Delegation**: Configures Chromium's internal smooth scrolling flags cleanly, eliminating micro-stutter on high refresh rate displays whilst allowing low-power devices to save compositor cycles.

***

## Notifications & Activity Overlay (`Ctrl + Shift + N`)

Review recent download events, browser system alerts, and foreground website notifications in one keyboard-driven drawer:

* **Filter Categories**: Press **1** through **4** (or **h** / **l** / **Left** / **Right**) to switch between **All**, **Downloads**, **System**, and **Web** events.
* **Persisted Global Mute**: Right-click the sidebar bell button to mute or unmute notifications across restarts. While muted, desktop alerts and site notification prompts are suppressed.
* **Foreground Web Alerts & Platform Limits**: Websites granted notification permission in standard workspaces populate the **Web** tab when they raise foreground `Notification` alerts on awake tabs. Background W3C Web Push (Google FCM, used by services such as Reddit and X.com) is unsupported by upstream Electron, and hibernated tabs suspend background web polling until reactivated.

***

## Opt-In Selection & Reader View Translation

When enabled in Preferences (**F1** or **Ctrl + H**) under **Privacy & Protection**, Mise provides lightweight translation across two isolated surfaces:

* **Selection Translation**: Highlight text on any webpage, right-click, and select **Translate Selection** to open a Tokyo Night translation card anchored directly adjacent to your selected text (automatically flipping above or below and clamping inside the viewport) with one-click **Copy** and **Save to Notes** actions. Press **Escape** or click outside to dismiss.
* **Native Reader View (`F9`)**: Click the **🌐 Translate** button in the Reader View toolbar to translate article headings and paragraphs inside the isolated Shadow DOM container. Once translated, clicking **✓ Original** toggles instantaneously back to the original text from memory without repeat network requests.





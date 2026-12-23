# Built-in Tools & Overlays

Mise Browser integrates downloads, notifications, hardware media offloading, QR sharing, resource accounting, and opt-in translation directly into the host chrome with zero extension bloat.

***

## Native Downloads Shelf (`Ctrl + Shift + D`)

Manage ongoing and current-session file downloads directly within the application without leaving your active tab:

* **Download Shelf Toggle**: Press **Ctrl + Shift + D** to display or hide the bottom downloads drawer.
* **Session-Only Retention**: The Downloads Shelf tracks active transfers and files downloaded during your current browser session; items in the shelf are not retained across application restarts. Completed download records persist across restarts in the **Notifications & Activity Overlay (`Ctrl + Shift + N`)**.
* **Live Progress & Speed**: Displays active transfers, download velocity, percentage completion, and elapsed time with visual progress indicators.
* **Tracked Path Containment**: Opening or revealing downloads via IPC handlers (`open-download`, `reveal-download`) is strictly restricted to canonical realpaths of tracked active and recent downloads. Untracked or arbitrary renderer-supplied paths are rejected.
* **Dangerous Extension Safeguards**: Downloaded files matching dangerous executable or script extensions (`.exe`, `.msi`, `.bat`, `.cmd`, `.com`, `.scr`, `.ps1`, `.vbs`, `.js`, `.jse`, `.wsf`, `.lnk`, `.jar`, `.sh`, `.run`, `.appimage`, `.desktop`, `.command`, `.app`, `.dmg`, `.pkg`, `.deb`, `.rpm`) are identified case-insensitively. Opening a dangerous file automatically diverts from direct execution to revealing the file safely inside the system file manager.
* **Non-Blocking File Manager Integration**: File manager discovery and revelation utilise asynchronous, non-blocking execution with timeouts over D-Bus (`org.freedesktop.FileManager1`) and XDG desktop configurations, ensuring the browser UI never freezes during disk or process operations.

***

## Notifications & Activity Overlay (`Ctrl + Shift + N`)

Review persisted download records, browser system alerts, and foreground website notifications in one keyboard-driven drawer:

* **Filter Categories**: Press **1** through **4** (or **h** / **l** / **Left** / **Right**) to switch between **All**, **Downloads**, **System**, and **Web** events.
* **Persisted History**: Completed download entries and system alerts are persisted in `~/.config/mise-browser/notifications.json` (up to 50 items) so they remain accessible after restarting Mise Browser.
* **Persisted Global Mute**: Right-click the sidebar bell button to mute or unmute notifications across restarts. Whilst muted, desktop alerts and site notification prompts are suppressed.
* **Auto-Hiding Sidebar Bell**: The Notifications bell in the sidebar hides automatically when the unread count is `0` and reappears when new unread notifications arrive. You can also move or remove it under **Preferences -> Sidebar Buttons** (see [Sidebar Settings](/guide/sidebar-settings)).
* **Foreground Web Alerts & Platform Limits**: Websites granted notification permission in standard workspaces populate the **Web** tab when they raise foreground `Notification` alerts on awake tabs. Background W3C Web Push (Google FCM, used by services such as Reddit and X.com) is unsupported by upstream Electron, and hibernated tabs suspend background web polling until reactivated.

***

## Low-Resource Media Offload (`mpv` & `yt-dlp`)

Offload video streams directly to the native `mpv` player with `yt-dlp` stream extraction:

* **Hardware Video Acceleration**: Bypasses heavy Chromium video decoding threads in favour of lightweight, native hardware acceleration (VA-API and VDPAU on Linux), saving substantial CPU cycles and resident memory.
* **Instant Keyboard Offload**: Press **Ctrl + Shift + Y** while viewing any YouTube video (`/watch`, `/shorts`, `/live`) or supported media stream to launch `mpv` immediately.
* **Status Bar Quick Action**: Whenever an active tab is displaying a supported video URL, a blue **MPV** badge appears in the bottom status bar for one-click offloading. Non-video pages (such as YouTube home feeds, channel profiles, or search results) suppress the badge automatically.
* **Context Menu Actions (Link vs Page)**:
  * **Play Link in mpv**: Right-click any video link or thumbnail on feeds, homepages, subscriptions, or search results to stream that video directly in `mpv` without having to load or open the video page in the browser first.
  * **Play Page in mpv**: When currently viewing an active video page in a tab, right-click anywhere on the page to offload the active video stream into `mpv`. Non-video pages omit this option to prevent `mpv` from failing on unplayable feed markup.
* **Automatic Tab Pausing**: When enabled in Preferences under **External Tools**, Mise automatically pauses HTML5 video in the active browser tab when launching `mpv` to eliminate dual playback and reclaim system resources.

***

## Send to Mobile (Zero-Cloud QR Code)

Transfer URLs directly to mobile devices without cloud relays, accounts, or telemetry:

* **Zero-Cloud Generation**: Generates pure vanilla ISO/IEC 18004 SVG QR codes entirely within local JavaScript. URLs are encoded directly on your machine without contacting remote QR APIs or telemetry servers.
* **Instant Activation**: Press **Ctrl + Shift + M** (or click the **QR** pill in the status bar) to display the QR code modal for the active web page.
* **Quick Dismissal**: Press **Escape** or click the close icon to dismiss the modal and immediately restore focus to the active tab.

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

## Opt-In Selection & Reader View Translation

When enabled in Preferences (**F1** or **Ctrl + H**) under **Privacy & Protection**, Mise provides lightweight translation across two isolated surfaces:

* **Selection Translation**: Highlight text on any webpage, right-click, and select **Translate Selection** to open a Tokyo Night translation card anchored directly adjacent to your selected text (automatically flipping above or below and clamping inside the viewport) with one-click **Copy** and **Save to Notes** actions. Press **Escape** or click outside to dismiss.
* **Native Reader View (`F9`)**: Click the **Translate** button in the Reader View toolbar to translate article headings and paragraphs inside the isolated Shadow DOM container. Once translated, clicking **Original** toggles instantaneously back to the original text from memory without repeat network requests.

***

## Interactive TUI Mode (`F8` / `q`) (Experimental)

> [!NOTE]
> Interactive TUI Mode is currently an experimental, unpolished feature under active refinement. Layout framing and media behaviour may vary across sites; user-reported issues and improvement ideas on GitHub Issues or Discord are warmly welcomed to help shape future updates.

Transform heavy, animation-dense web applications into a calm, keyboard-first terminal view whilst preserving real Chromium authentication, passkeys, end-to-end encryption, and workspace partitioning:

* **Instant Toggle & Status Pill**: Press **F8** globally, **q** in Normal Mode, or run **Toggle TUI Mode on Active Tab** from the Command Palette (**Ctrl + P**). Whilst active, a subtle `[TUI]` pill (or `[TUI: Reddit]`, `[TUI: X]`, `[TUI: WhatsApp]` when a site recipe matches) appears in the bottom status bar; click it to exit.
* **Tier 1 (Universal TUI Engine)**: Applies Tokyo Night and light-mode monospace styling, disables CSS animations, transitions, shadows, and rounding, and keeps foreground images and video thumbnails visible. Autoplay is disabled by default (`autoplay` stripped, `preload="metadata"` enforced, and programmatic `.play()` gated until explicit user activation).
* **Tier 2 (Site-Specific Recipes)**: Built-in recipes for **Reddit** (`reddit.com`), **X** (`x.com`, `twitter.com`), and **WhatsApp Web** (`web.whatsapp.com`) preserve desktop 3-column layouts, apply alternating post border colours on Reddit and X so adjacent posts stay distinct, enforce autoplay guards on custom video players, and add optional `j`/`k` item stepping, `Enter` to open, `o` to play or pause focused video, and `/` to focus search.
* **Mode Coordination**: Temporarily suspends Dark Reader whilst TUI Mode is active (restoring it cleanly on exit) and exits automatically if Reader View is opened.

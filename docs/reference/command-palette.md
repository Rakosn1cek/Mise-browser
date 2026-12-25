# Command Centre & Palette Reference

The Command Centre gives you rapid, searchable access to all Mise operations, internal features, and keyboard shortcuts from a full-page educational overlay.

---

## Accessing the Command Centre

![Mise Browser Command Centre Overlay](/screenshots/command-centre.webp)

- Press **Ctrl + P** from anywhere in Mise.
- Type to fuzzy-search commands, shortcuts, and keywords dynamically.
- Click category filter chips (**All**, **Tabs & Navigation**, **Workspaces & Dashboard**, **Split View**, **Performance & Memory**, **Tools & Notes**, **User Scripts & Styles**, **Preferences & System**) or use **Left** and **Right** arrow keys when the list is focused to switch categories.
- Use **Up** and **Down** arrow keys anywhere in the overlay (whether focused on the search input, list, execute button, or close button) to navigate commands.
- Press **Tab** to cycle focus cleanly between the search input, command list, execute button, and close button (trapped within the overlay, cycling back to the top without escaping).
- View the right-hand **Feature Inspector** card for in-depth architecture descriptions, default and customised keybindings, and workflow tips.
- Press **Enter** or click **Execute Action** to run the selected action.
- Press **Escape** or click the close button to dismiss the overlay and return focus to your webpage.

---

## Two-Column Interface Layout

1. **Left Column (Command List)**: A compact, categorised list of operations featuring icons, action titles, category tags, and active keybinding badges.
2. **Right Column (Feature Inspector)**: A static preview panel detailing the selected or hovered command, displaying its assigned shortcut, action identifier, operational architecture, workflow recommendations, and a direct execution trigger.
3. **Clipboard-Mediated Terminal Fallback**: If an entered search does not match any internal command, pressing Enter or executing the fallback stages the sanitised instruction onto your clipboard for external terminal execution via the air-gapped handshake (backed by Mise Sentinel when enabled).
4. **Mise Sentinel Commands (`Tools & Notes`)**: `Configure Mise Sentinel Protection Level` is always available to switch between Minimal / Off, Balanced Guard, and Full Sentinel. When `sentinel_enabled` is true, `Open Mise Sentinel Security Console`, `Open Mise Sentinel Quarantine Vault`, `Scan Clipboard with Mise Sentinel`, and `Cycle Active Workspace Sentinel Posture` appear dynamically in the palette.

---

## Modular Subsystem Architecture

The Command Palette and Preferences subsystems are decoupled into focused vanilla ES modules paired with on-demand HTML templates (`templates/command-palette.html` and `templates/preferences.html`):

* **`modules/overlays/commandPalette.js`**: Dedicated overlay controller (<400 lines) managing palette visibility, search filtering, category chip cycling, inspector rendering, keyboard navigation, and facade re-exports for backward compatibility.
* **`modules/overlays/commandCatalog.js`**: Lean facade (<100 lines) assembling `COMMAND_DEFINITIONS` in contiguous category order, compiling `commandRegistry`, and providing dynamic keybind resolution, shortcut badge formatting, and recent command history.
* **`modules/overlays/commands/`**: Three domain command modules (`navigationCommands.js`, `toolsCommands.js`, `systemCommands.js`, each <550 lines) grouping static command entries by functional area.
* **`modules/overlays/preferences.js`**: Dedicated 9-tab Preferences modal controller (`#PreferencesOverlay`) handling focus trapping, settings hydration, interactive keybind editing, and live IPC updates.
* **`modules/emailHandler.js`**: Webmail URL normalisation, parameter composition, and system `mailto:` dispatch.
* **`modules/webrtcController.js`**: WebRTC IP leak protection policy state, labels, cycling, and runtime IPC synchronisation.

---

## Categorised Command Directory

### Tabs & Navigation

| Command Title | Shortcut | Action ID | Description |
| :--- | :--- | :--- | :--- |
| **New Blank Tab** | `Ctrl+T` | `spawn-tab` | Creates an isolated webview in the current workspace loading the offline Zen Bento New Tab Deck. |
| **Focus Status Bar Address Bar** | `Ctrl+L` | `toggle-address` | Focuses status bar address bar with upward query completion and search aliases. |
| **Toggle Actionable History** | `Ctrl+Shift+H` | `toggle-history` | Local `history.json` ledger with live filtering, single-entry deletion, and full purging. |
| **Toggle Link Hints Overlay** | `Ctrl+F` | `trigger-hints` | Letter tags overlaid on clickable webpage links for keyboard browsing. |
| **Trigger Glance Hints (Preview)** | `Ctrl+G` / `gh` | `trigger-glance` | Ephemeral Tab Peek link hints for floating previews without creating tabs. |
| **Find In Page** | `Ctrl+Shift+F` / `/` | `toggle-find` | In-page text search overlay across active webview content. |
| **Find Next Match** | `n` / `Enter` | `find-next` | Navigates to the next search match on the current page. |
| **Find Previous Match** | `N` / `Shift+Enter` | `find-previous` | Navigates to the previous search match on the current page. |
| **Reload Active Tab** | `Ctrl+R` / `r` | `reload-active-tab` | Refreshes current webview document while preserving session state. |
| **Close Current Tab** | `Ctrl+X` | `remove-tab` | Disposes of active webview and reclaims allocated V8 heap memory. |
| **Restore Last Closed Tab** | `Ctrl+Shift+R` / `u` | `restore-closed-tab` | Reopens the most recently closed tab in the active workspace (in-memory LIFO stack, excluded in Private). |
| **Pin / Unpin Active Tab** | `F4` / `p` | `toggle-pin-tab` | Pins essential tab to the top of the workspace or unpins it. |
| **Rename Active Tab** | `F2` | `rename-tab` | Opens an inline editor to set a custom display name on the active sidebar tab. |
| **Reset Active Tab Name** | - | - | Clears the custom sidebar name on the active tab and restores the live webpage title. |
| **Zoom In** | `Ctrl+=` | `zoom-in` | Increases active webview zoom factor up to 500%. |
| **Zoom Out** | `Ctrl+-` | `zoom-out` | Decreases active webview zoom factor down to 25%. |
| **Reset Zoom (100%)** | `Ctrl+0` | `zoom-reset` | Restores webview zoom factor back to 100% default. |
| **Focus Sidebar Tab List** | `s` (Normal mode) | `focus-sidebar` | Moves keyboard focus directly into the vertical tab list. |
| **Focus Navigation Buttons** | `Ctrl+Tab` | `focus-nav-buttons` | Cycles keyboard focus across toolbar navigation controls. |
| **Focus Active Webview** | `Ctrl+W` | `focus-webview` | Returns keyboard and typing focus directly to the guest webpage. |
| **Toggle Sidebar (Expand / Collapse)** | - | - | Alternates sidebar between its expanded width (default 260px, resizable) and 36px icon strip. |
| **Toggle Status & Mode Bar** | `Ctrl+/` | `toggle-status-bar` | 30px footer status bar displaying modal state, target URL, and TLS encryption. |
| **Cycle Address Bar Placement** | - | - | Rotates the URL / address bar between Bottom (Status Bar), Top, and Sidebar. |
| **Toggle Auto-Collapse Sidebar** | - | - | Pins sidebar open or enables auto-shrink to 36px strip with hover expansion. |
| **Reset Sidebar Width (Default 260px)** | - | - | Resets the vertical sidebar width back to 260px and saves the default. |
| **Toggle Zen Mode (Hide Sidebar)** | `Ctrl+Shift+Z` / `z` (Normal mode) | `toggle-zen-mode` | Completely hides peripheral sidebar chrome for edge-to-edge reading. |

### Workspaces & Dashboard

| Command Title | Shortcut | Action ID | Description |
| :--- | :--- | :--- | :--- |
| **Toggle Workspace Dashboard** | `Ctrl+Shift+W` | `toggle-dashboard` | Full-page hierarchical tree of all workspaces, tabs, and windows. |
| **Create New Workspace** | - | `create-workspace` | Opens the workspace creation dialogue to register a new isolated container partition. |
| **Rename Active Workspace** | - | `rename-workspace` | Renames the current container workspace and migrates active tabs to the new partition. |
| **Delete Active Workspace** | - | `delete-workspace` | Removes the active container workspace and its tabs after confirmation. |

### Split View

| Command Title | Shortcut | Action ID | Description |
| :--- | :--- | :--- | :--- |
| **Toggle Dual-Split View (Side-by-Side)** | `Ctrl+Shift+S` | `toggle-split` | Tiles two webviews side by side in equal columns for multitasking. |
| **Toggle Dual-Split View (Stacked)** | - | - | Tiles two webviews stacked vertically in top and bottom rows. |
| **Cycle Split View Orientation** | - | - | Cycles layout geometry between vertical side-by-side and horizontal stacked. |
| **Switch Split Pane Focus** | `Ctrl+O` | `switch-split-focus` | Moves active input and scroll focus to the opposite split pane. |
| **Swap Split Panes** | `Ctrl+\` | `swap-split-panes` | Reverses positions of primary and secondary split panes. |
| **Close Split View** | - | - | Exits dual-split mode and restores primary webview to full viewport. |

### Performance & Memory

| Command Title | Shortcut | Action ID | Description |
| :--- | :--- | :--- | :--- |
| **Toggle Task Manager (Tab Resource Inspector)** | `Ctrl+Shift+T` | `toggle-task-manager` | Inspect live CPU and RAM usage (PSS, RSS, USS) per tab and hibernate heavy tabs. |
| **Hibernate Inactive Tabs** | - | - | Detaches background webviews from DOM to free CPU cycles and RAM. |
| **Wake All Tabs in Workspace** | - | - | Restores and reconnects all sleeping tabs in the active workspace. |

### Tools & Notes

| Command Title | Shortcut | Action ID | Description |
| :--- | :--- | :--- | :--- |
| **Toggle Notes & Reminders** | `Ctrl+N` | `toggle-notes` | Local-first file manager for Markdown notes (`notes/`) and reminders (`reminders/`). |
| **Create New Note** | - | `create-new-note` | Opens an empty Markdown note editor and prompts for a title on save. |
| **Create New Reminder** | - | `create-new-reminder` | Opens the Create Reminder modal to schedule a local desktop notification. |
| **Save Selected Text to New Note** | `Ctrl+Shift+C` | `save-selection-to-notes` | Opens selected web text inside a new Markdown note ready to save. |
| **Export Article to Notes** | `Ctrl+Shift+E` | `export-reader-to-notes` | Saves active distilled Reader View article or page clipping as a new titled Markdown note in `notes/`. |
| **Export Article to External Note App** | - | `export-reader-to-external` | Saves clipping as standalone Markdown note and opens in preferred note app. |
| **Open Quick Notes in External Application** | - | `open-notes-external` | Opens `notes/Quick Notes.md` in configured external note app or system default editor. |
| **Bookmarks & Quickmarks Manager** | `Ctrl+Shift+B` | `toggle-bookmarks` | Ledger manager for saved bookmarks and single-key quickmarks. |
| **Bookmark Current Page** | `Ctrl+Shift+A` | `add-bookmark` | Saves current webpage title and URL into bookmarks collection. |
| **Set Quickmark** | `Ctrl+Shift+Q` | `set-quickmark` | Binds active webpage to an instant single-key navigation shortcut. |
| **Jump to Quickmark** | `Ctrl+J` | `jump-quickmark` | Prompts for assigned quickmark character to navigate immediately. |
| **Toggle Notifications & Activity** | `Ctrl+Shift+N` | `toggle-notifications` | Central activity feed for downloads, update alerts, permissions, and web notifications. |
| **Toggle Downloads Shelf** | `Ctrl+Shift+D` | `toggle-downloads` | Bottom drawer showing transfer speed, progress bars, and file links. |
| **Play Video in mpv (Low-Resource Offload)** | `Ctrl+Shift+Y` | `play-in-mpv` | Offloads active video stream to native `mpv` with `yt-dlp` extraction. |
| **Send to Mobile (Zero-Cloud QR Code)** | `Ctrl+Shift+M` | `send-to-mobile` | Generates a local SVG QR code for the active URL with zero network requests. |
| **Verify Site Certificate / Inspect TLS** | `Ctrl+Shift+K` | `inspect-site-certificate` | Opens the X.509 site certificate inspector and live TLS verification modal. |
| **Toggle Active Webview DevTools** | `F12` / `Ctrl+Shift+I` | `toggle-devtools` | Chromium developer tools for inspecting DOM, network, and console. |
| **Toggle Global Media Playback** | `F10` | `toggle-global-media` | Global play and pause toggle across all active media streams. |
| **Toggle Tab Audio Mute** | `Ctrl+M` / `m` | `toggle-tab-audio-mute` | Mute or unmute audio output on active tab without pausing playback. |
| **Toggle Global Audio Mute** | `M` (Normal mode) | `toggle-global-audio-mute` | Mute or unmute audio output across all tabs and workspaces simultaneously. |
| **Toggle Dark Reader on Active Tab** | `Ctrl+D` / `d` | `toggle-dark-reader` | Inverts web page colours into high-contrast dark theme. |
| **Toggle TUI Mode on Active Tab** | `F8` / `q` | `toggle-tui-mode` | Strips animations and disables autoplay into a monospace terminal view with recipes for Reddit, X, and WhatsApp (experimental). |
| **Toggle Reader View on Active Tab** | `F9` / `e` | `toggle-reader-view` | Distils webpage into a clean, distraction-free reading layout. |

### User Scripts & Styles

| Command Title | Shortcut | Action ID | Description |
| :--- | :--- | :--- | :--- |
| **Open User Scripts Directory** | - | - | Opens `~/.config/mise-browser/scripts` in default system file manager. |
| **Open User Styles Directory** | - | - | Opens `~/.config/mise-browser/styles` in default system file manager. |
| **Open User Script Storage Directory** | - | - | Opens `~/.config/mise-browser/script-storage` in default system file manager. |
| **Reload User Scripts and Styles** | - | - | Hot-reloads custom scripts and stylesheets across active webviews. |

### Preferences & System

| Command Title | Shortcut | Action ID | Description |
| :--- | :--- | :--- | :--- |
| **Open Preferences** | `Ctrl+H` | `toggle-help` | Full-page settings view for GPU switches, memory caps, and themes. |
| **Toggle Clock & Date Display** | - | `toggle-clock` | Shows or hides the live clock in the sidebar. |
| **Cycle Clock Format** | - | `cycle-clock-format` | Rotates clock format between standard date and time, compact time, and seconds. |
| **Toggle Window Controls** | - | `toggle-window-controls` | Shows or hides window management buttons at the top of the sidebar. |
| **Switch to Private Workspace** | `Ctrl+Shift+P` | `toggle-private-mode` | Switches to the isolated Private workspace with volatile in-memory storage. |
| **Open Diagnostics & Health Hub** | - | `open-diagnostics` | View local system health, runtime memory breakdown, and sanitised logs. |
| **Toggle Diagnostics Recording** | - | `toggle-diagnostics-recording` | Toggles local in-memory event recording for reproduction and bug reports. |
| **Check for Updates** | - | - | Checks GitHub Releases ledger for newer Mise versions. |
| **Show Welcome & Quick Start Guide** | - | `show-welcome` | Opens the offline onboarding guide and keyboard cheat sheet. |
| **Show What's New** | - | - | Opens offline release highlights and changelog for the active version. |
| **Submit Feedback or Report Bug** | - | `submit-feedback-or-report-bug` | Opens GitHub Issues in a new tab to report bugs or submit feedback. |
| **Send Feedback via Email** | - | `contact-developer-email` | Opens default desktop email client addressed to the developer with pre-filled version details. |
| **Join Matrix Community Chat** | - | `open-matrix-community` | Opens official Mise Browser Matrix community room in a new tab. |
| **Open GitHub Discussions** | - | `open-github-discussions` | Opens GitHub Discussions in a new tab to share setups and ideas. |
| **Test Clean Google Sign-In Flow** | - | `test-google-signin` | Launches Google Sign-In in a clean, volatile scratch partition to audit authentication health. |
| **Toggle Colour Theme (Dark / Light)** | - | - | Swaps UI styling and webview shader inversion between dark and light. |
| **Toggle Application Menu Bar** | `F1` | `toggle-menu-bar` | Shows or hides the native top window menu bar. |
| **WebRTC Policy: Balanced (Default)** | - | `webrtc-policy-balanced` | Restricts WebRTC to default public interface only to avoid LAN IP leakage. |
| **WebRTC Policy: Strict (Proxy Safe)** | - | `webrtc-policy-strict` | Disables non-proxied UDP to force WebRTC traffic through VPN or proxy. |
| **WebRTC Policy: Completely Disabled** | - | `webrtc-policy-disabled` | Completely disables WebRTC peer connection creation in webviews. |
| **WebRTC Policy: Permissive** | - | `webrtc-policy-permissive` | Allows standard WebRTC public and private interface binding. |
| **Cycle WebRTC Privacy Policy** | - | `cycle-webrtc-policy` | Cycles through available WebRTC leak prevention policies on the fly. |
| **Toggle WebRTC Leak Protection** | - | `toggle-webrtc-protection` | Quick toggle between strict proxy-safe and balanced policies. |
| **Inspect WebRTC Privacy Status** | - | `inspect-webrtc-status` | Displays currently active WebRTC IP policy in the status bar. |
| **Manage Blocked Sites** | - | `manage-blocked-sites` | Opens the Blocked Sites list in Preferences to block domains and subdomains across all workspaces. |
| **Block Current Domain** | - | `block-current-domain` | Adds the active tab hostname to Blocked Sites (removing it from Trusted Sites if present) and blocks access immediately. |

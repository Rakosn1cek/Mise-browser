# Keyboard Shortcuts Reference

All keyboard shortcuts in Mise Browser are fully customisable via `~/.config/mise-browser/keybinds.json`.

---

## Default Shortcut Bindings

![Mise Browser Help and Shortcuts Reference](/screenshots/preferences-4.webp)

### Navigation & Workspaces

| Shortcut | Action | Description |
| :--- | :--- | :--- |
| **F1** | `toggle-menu-bar` | Toggles the Mise Settings and Menu Bar |
| **Ctrl + T** | `spawn-tab` | Opens a new tab with the offline Zen Bento New Tab Deck |
| **Ctrl + L** | `toggle-address` | Focuses the centered status bar address bar |
| **Ctrl + X** | `remove-tab` | Closes the currently active tab or selected dashboard node |
| **Ctrl + Shift + R** | `restore-closed-tab` | Restores the most recently closed tab in the active workspace (in-memory only, excluded in Private) |
| **Ctrl + Shift + W** | `toggle-dashboard` | Opens the Workspace Dashboard tree overlay |
| **Ctrl + Shift + F** | `toggle-find` | In-page text search overlay across active webview content |
| **Ctrl + R** | `reload-active-tab` | Reloads the active tab |
| **Ctrl + Tab** | `focus-nav-buttons` | Focuses the sidebar navigation buttons (press Down Arrow or Tab to enter the tab list) |
| **Ctrl + Shift + N** | `toggle-notifications` | Opens the Notifications & Activity overlay |
| **Ctrl + Shift + T** | `toggle-task-manager` | Opens the Task Manager (Tab Resource Inspector) overlay |
| **Ctrl + W** | `focus-webview` | Moves focus directly into the active web page |
| **Ctrl + Shift + Z** | `toggle-zen-mode` | Toggles Zen Mode (hide / show sidebar) |
| **Ctrl + P** | `toggle-palette` | Opens the Command Palette |
| **Ctrl + Shift + P** | `toggle-private-mode`| Switches focus to or from the permanent Private workspace |
| **Ctrl + H** | `toggle-help` | Opens the Preferences and settings overlay |
| **Ctrl + N** | `toggle-notes` | Opens the Markdown quick-notes overlay |
| **Ctrl + Shift + B** | `toggle-bookmarks` | Opens the Bookmarks and Quickmarks overlay |
| **Ctrl + Shift + H** | `toggle-history` | Opens the Actionable History overlay |
| **Ctrl + Shift + D** | `toggle-downloads` | Toggles the native download shelf |
| **Ctrl + /** | `toggle-status-bar` | Toggles the bottom status and mode footer bar |
| **Ctrl + Shift + S** | `toggle-split` | Toggles dual split view (1x2 side by side comparison) |
| **Ctrl + O** | `switch-split-focus` | Cycles keyboard focus between split pane 1 and pane 2 |
| **Ctrl + \\** | `swap-split-panes` | Swaps the positions of pane 1 and pane 2 |
| **F4** | `toggle-pin-tab` | Pins or unpins the active tab (anchored at top, closure-protected) |
| **F2** | `rename-tab` | Renames the active tab inline in the sidebar |

### Web Interaction & Power Tools

| Shortcut | Action | Description |
| :--- | :--- | :--- |
| **Ctrl + F** | `trigger-hints` | Toggles Link Hints overlay for mouse-free clicking |
| **Ctrl + G** | `trigger-glance` | Toggles Ephemeral Tab Peek (Glance) hints for previewing links |
| **Shift + Click** | `peek-preview` | Opens link in floating Glance preview window |
| **Ctrl + D** | `toggle-dark-reader` | Toggles Dark Reader high-contrast dark theme on active tab |
| **F8** | `toggle-tui-mode` | Toggles Interactive TUI Mode (monospace styling, autoplay guard, and site recipes; experimental) |
| **F9** | `toggle-reader-view` | Toggles Native Reader View (distilled readable article format) |
| **Enter** / **n** | `find-next` | Finds next match in active page |
| **Shift + Enter** / **N** | `find-previous` | Finds previous match in active page |
| **Ctrl + Shift + E** | `export-reader-to-notes` | Exports distilled Reader View article or page clipping as a new titled Markdown note in `notes/` |
| **Ctrl + Shift + C** | `save-selection-to-notes` | Opens selected web text in a new Markdown note |
| **Ctrl + Shift + Q [key]** | `set-quickmark` | Binds current page URL to any single key |
| **Ctrl + J [key]** | `jump-quickmark` | Jumps instantly to the URL bound to that key |
| **Ctrl + Shift + A** | `add-bookmark` | Saves the current tab into `bookmarks.json` |
| **F10** | `toggle-global-media` | Plays or pauses media playback globally |
| **Ctrl + M** | `toggle-tab-audio-mute` | Mutes or unmutes audio on active tab |
| **Ctrl + Shift + Y** | `play-in-mpv` | Offloads active video to native mpv (hardware-accelerated media offload) |
| **Ctrl + Shift + M** | `send-to-mobile` | Generates a local SVG QR code modal to open the active page on mobile |
| **Ctrl + Shift + K** | `inspect-site-certificate` | Opens the Site Certificate Verification & TLS Inspector modal |
| **Ctrl + Shift + L** | `autofill-credentials` | Opens the opt-in External Password Manager Bridge picker (Bitwarden CLI, KeePassXC, or custom command) |
| **Ctrl + =** / **Ctrl + WheelUp** | `zoom-in` | Enlarge active webview content zoom level |
| **Ctrl + -** / **Ctrl + WheelDown** | `zoom-out` | Reduce active webview content zoom level |
| **Ctrl + 0** | `zoom-reset` | Reset active webview content zoom level to default 100% |
| **Ctrl + Shift + I** | `toggle-devtools` | Opens Chromium DevTools in a dedicated window |
| **F12** | `toggle-devtools` | Secondary shortcut for DevTools |

---

## Modal Navigation (NORMAL Mode)

When viewing web content without an active text field or prompt, Mise operates in **NORMAL Mode**, allowing Vim-style single-key and two-key sequence navigation without modifier chords. All NORMAL mode bindings (except `Escape`, which always exits Insert mode and clears pending sequences) can be remapped or unbound in **Preferences -> Keybinds -> Vim NORMAL Mode** or under the `vim` object in `~/.config/mise-browser/keybinds.json`, and updates apply live to open tabs without reloading:

| Key | Description |
| :--- | :--- |
| `j` / `k` | Scroll down / up (80px) |
| `d` | Toggle Dark Reader on active tab |
| `h` / `l` | Scroll left / right (80px) |
| `gg` | Jump to top of page |
| `G` | Jump to bottom of page |
| `t` | Open new tab |
| `x` | Close current tab |
| `u` | Restore last closed tab in active workspace |
| `o` | Focus status bar address bar |
| `r` / `R` | Reload / Force reload current tab |
| `H` / `L` | History back / History forward |
| `/` | In-page text search |
| `n` | Find next match |
| `N` | Find previous match |
| `f` | Trigger Link Hints overlay |
| `gh` | Trigger Ephemeral Tab Peek (Glance) hints to preview link |
| `e` | Toggle Native Reader View |
| `q` | Toggle Interactive TUI Mode on active tab (experimental) |
| `m` | Toggle audio mute on active tab |
| `M` | Toggle audio mute globally across all tabs |
| `p` | Toggle pinned status on active tab |
| `w` | Open Workspace Dashboard |
| `s` | Focus sidebar tab list (`#TabList`) directly and show `1` to `9` jump badges |
| `z` | Toggle Zen Mode (hide or show sidebar completely) |
| `y` | Copy current page URL to clipboard |
| `?` | Open Preferences and Settings overlay |
| `i` | Enter INSERT mode |
| `Escape` | Blur active input field and return to NORMAL mode |
| `Shift + Escape` | Toggle PASSTHROUGH mode (sends raw keys to web applications) |

### Sidebar Navigation Mode (`s` or `Ctrl + Tab` -> Down)

When keyboard focus is inside the sidebar tab list (`#TabList`), `1` to `9` index badges appear over tab favicons:

| Key | Description |
| :--- | :--- |
| `1` - `9` | Jump directly to tab 1 through 9 (waking only that specific tab) |
| `j` / `k` or `↓` / `↑` | Move visual cursor outline through tabs without waking hibernated tabs |
| `Enter` / `Space` | Activate and wake the highlighted tab under the cursor |
| `l` / `→` | Activate the highlighted tab and return keyboard focus to the webview |
| `←` | Focus navigation action buttons |
| `x` | Close the tab under the cursor without waking it into memory |
| `y` | Copy the URL of the tab under the cursor to the clipboard |
| `R` / `F2` | Rename the active tab inline in the sidebar |
| `t` | Open new blank tab |
| `o` | Focus status bar address bar |
| `w` | Open Workspace Dashboard |
| `z` | Enter Zen Mode (hide sidebar completely and focus active webview) |
| `Escape` | Dismiss expanded sidebar and return focus to the active webview |

---

## Notifications & Activity Overlay Navigation

When the Notifications & Activity overlay is active (`Ctrl + Shift + N` or clicking the sidebar bell), persisted feed items and live category counts are displayed across filter chips:

| Key | Action |
| :--- | :--- |
| `←` / `→` or `h` / `l` | Cycle category filter chips (All, Downloads, System, Web) |
| `1` - `4` | Switch directly to category (1: All, 2: Downloads, 3: System, 4: Web) |
| `↓` / `↑` or `j` / `k` | Move cursor through activity items |
| `Enter` | Trigger primary action of highlighted item |
| `x` | Dismiss highlighted notification item |
| `c` | Clear notifications in the active view |
| `Tab` / `Shift + Tab` | Cycle focus between controls, category chips, and feed items |
| `Escape` | Dismiss overlay and restore focus to active webview |

---

## Task Manager Overlay Navigation

When the Task Manager (Tab Resource Inspector) overlay is active (`Ctrl + Shift + T`):

| Key | Action |
| :--- | :--- |
| `↓` / `↑` or `j` / `k` | Move cursor through open tabs across workspaces |
| `z` | Hibernate highlighted background tab immediately and compact memory |
| `Enter` | Jump directly to the highlighted tab (switching workspace if needed) |
| `x` | Close the highlighted tab (pinned tabs remain protected) |
| `r` | Refresh live CPU and memory metrics |
| `Tab` / `Shift + Tab` | Cycle focus across header controls (Hibernate All, Refresh, Close) |
| `Escape` | Dismiss overlay, stop polling, and restore focus to active webview |

---

## Actionable History Overlay Navigation

When the History overlay is active (`Ctrl + Shift + H`):

| Key | Action |
| :--- | :--- |
| `↓` / `↑` | Move selection cursor through matching history entries |
| `Enter` | Open the highlighted history entry in a new tab |
| `x` / `Delete` | Remove the highlighted history entry from `history.json` (`x` deletes when search is empty or after list navigation) |
| `Tab` / `Shift + Tab` | Cycle focus between the search input, Purge History button, and Close button |
| `Escape` | Dismiss overlay and restore focus to active webview |

---

## Site Certificate Inspector Navigation

When the Site Certificate Inspector modal is active (`Ctrl + Shift + K` or clicking the status bar security badge):

| Key | Action |
| :--- | :--- |
| `r` | Run live TLS verification handshake (HTTPS pages) |
| `c` | Copy the leaf certificate SHA-256 fingerprint to clipboard |
| `Tab` / `Shift + Tab` | Cycle focus across modal action buttons (Re-verify Live, Copy SHA-256, Copy PEM, Revoke Exception, Close) |
| `Escape` | Dismiss modal and restore focus to active webview |

---

## Customising Shortcuts (`keybinds.json`)

Keybindings are decoupled from source code and managed by `keybinds.js`. You can customise shortcuts directly inside Mise Browser or by editing `~/.config/mise-browser/keybinds.json`.

### In-App Keybind Editor (Preferences)

Press `Ctrl + H` to open **Preferences** and switch to the **Keybinds** tab (or click **Edit Keybinds** from **Help & Shortcut Reference**):

1. **Replace or Add Chords**: Click any shortcut badge to record a replacement chord, or click **Add** / **Bind** to assign additional chords (up to 8 per action). Press `Escape` at any time to cancel recording.
2. **Unbind or Reset**: Click the `x` icon on a badge to remove that chord, click **Reset** on a row to restore its default binding, or use **Reset All to Defaults** in the toolbar to restore every action.
3. **Conflict Resolution**: If a pressed chord is already assigned to another action, an inline banner prompts you to **Reassign** or **Cancel**.
4. **Live Persistence**: Every edit writes immediately to `~/.config/mise-browser/keybinds.json` with `0600` permissions and updates global shortcuts, the Command Palette, and Help badges without restarting. Use **Reload from Disk** after editing `keybinds.json` in an external editor.

### Editing `keybinds.json` Directly

```text
~/.config/mise-browser/keybinds.json
```

### Example Custom Configuration

```json
{
  "spawn-tab": "Ctrl+T",
  "toggle-address": "Ctrl+O",
  "remove-tab": ["Ctrl+W", "Ctrl+D", "Ctrl+Q"],
  "focus-sidebar": "Ctrl+Shift+E",
  "focus-webview": "Ctrl+Shift+B",
  "trigger-hints": "Ctrl+F",
  "toggle-zen-mode": "F11"
}
```

- **Modifiers**: Use `Ctrl`, `Shift`, or `Meta` combined with `+` (avoid `Alt` to prevent conflicts with Linux tiling window managers).
- **Multiple Bindings**: Assign an array of strings to bind multiple shortcuts to the same action (e.g. `["Ctrl+W", "Ctrl+D"]`).
- **Reloading**: Customisations apply immediately upon restarting Mise, or automatically when modifying bindings via the internal configuration bridge.

### Unassigned Workspace Actions
These actions can be triggered via the Command Palette (`Ctrl + P`) or assigned custom chords in `keybinds.json`:
- `create-workspace`: Opens the workspace creation prompt to register a new container partition.
- `rename-workspace`: Renames the active container workspace and migrates its tabs.
- `delete-workspace`: Deletes the active container workspace after confirmation.

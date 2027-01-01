# Keyboard & Modal Navigation

Mise Browser is built around a keyboard-driven workflow, enabling efficient navigation of complex web pages without reaching for a pointing device.

***

## Link Hints Overlay (`Ctrl + F` / `f`)

Link Hints allow you to click any link, button, or input field on a web page using short letter combinations:

1. Press **Ctrl + F** (or **f** in NORMAL mode) to trigger the hint labels.
2. Mise injects two-letter tags over every clickable element on the page, using an ergonomic left-hand home-cluster layout: `q, w, e, a, s, d, z, x, c, r, f, v`.
3. Type the two letters corresponding to your target element:
   - Links navigate immediately.
   - Text inputs and search bars automatically receive focus for immediate typing.
4. Press **Escape** or press **Ctrl + F** again to dismiss hints without clicking.

The link hinter script is injected directly upon guest page readiness and operates independently of tab indexing, ensuring transferred, restored, and background tabs always receive link hinting capabilities. It also applies ancestor-aware visibility filtering alongside WAI-ARIA `treeitem`, roving-`tabindex`, and pointer-styled list-row detection so modern web apps remain cleanly navigable without phantom badges. Whilst hints are active, the status bar mode badge reflects **HINTS** mode live.

***

## Ephemeral Tab Peek ("Glance")

Mise features a floating, non-modal link preview window ("Glance") engineered with zero background memory residue when closed:

1. **Triggering Glance**:
   - **Shift + Click**: Hold `Shift` and click any hyperlink on a webpage to preview it immediately.
   - **Vim Hint Sequence (`gh`)**: Press `g` followed by `h` within 500ms in NORMAL mode (or press `Ctrl + G`) to display purple link hints (`#bb9af7`). Typing a hint code opens the target link in the Glance window.
2. **Floating Mini Browser**:
   - Opens as a movable, resizable floating window inside Mise, keeping the underlying page interactive and persisting across tab switches.
   - Drag the header to move it, drag the bottom-right grip to resize it, or double-click the header (or use the header buttons) to **Minimise** to a slim bottom-right pill or **Maximise** to the content area. Clicking the minimised pill restores Glance, and media continues playing whilst minimised.
   - Glance automatically scales proportionally to the main browser window size when resized or reopened in a smaller window, keeping the preview fully in view.
   - Includes **Back**, **Forward**, and **Reload** controls, and remembers its open state (for non-private workspaces), mode, and last size/position across restarts (whilst private previews never persist to disk).
   - Runs in the current workspace container partition, sharing authentication state without leaking session data.
3. **Dismissal & Isolation**:
   - Pressing **Escape** in the main page leaves Glance open; pressing **Escape** whilst Glance is focused, clicking the close button, or switching across the **Private** workspace boundary unmounts the preview frame immediately.
   - Invokes guest webview destruction to halt all media, abort event listeners, and detach DOM nodes completely, releasing memory back to the operating system.
   - Keyboard focus returns directly to the underlying page without intermediate clicks.
4. **Promotion to Permanent Tab**:
   - Press **Ctrl + Enter** (when Glance is focused) or click **Open in Tab** to convert the preview into a permanent tab within your active workspace.

***

## Modal Navigation Engine

Mise Browser provides a Vim-inspired modal navigation engine that frees you from chorded modifiers during routine web browsing. The engine distinguishes between four primary operational states reflected in the status bar mode badge:

1. **NORMAL Mode**: The default state. Home-row keys control page scrolling and browser actions without requiring Ctrl or Alt chords.
2. **INSERT Mode**: Automatically entered whenever you click or focus a text input, search box, or content-editable field (or press `i` explicitly). Keystrokes pass directly into the field. Pressing **Escape** blurs the field and immediately returns to **NORMAL** mode.
3. **PASSTHROUGH Mode**: Designed for rich web applications like Google Docs, spreadsheets, design suites, and cloud terminals. In passthrough mode, all keystrokes pass directly to the guest web application without browser interception. Toggle passthrough mode at any time using **Shift + Escape** or by clicking the mode badge in the status bar.
4. **HINTS Mode**: Automatically active whilst link hints are displayed over the page (`Ctrl + F` or `f` in NORMAL mode). The status bar indicator synchronises live via guest DOM mutation monitoring, returning to NORMAL mode upon hint selection or dismissal.

### NORMAL Mode Keymap

| Key | Action | Description |
| :--- | :--- | :--- |
| `j` | Scroll Down | Scroll down by 80px |
| `k` | Scroll Up | Scroll up by 80px |
| `d` | Dark Reader | Toggles high-contrast dark theme on active tab |
| `u` | Restore Closed Tab | Reopens the most recently closed tab in the active workspace (excluded in Private) |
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
| `s` | Focus Tab List | Moves keyboard focus directly to the sidebar tab list (`#TabList`) |
| `z` | Zen Mode | Hides or shows the sidebar completely for distraction-free browsing |
| `y` | Yank URL | Copies current URL to clipboard with status bar feedback |
| `i` | Insert Mode | Explicitly enters INSERT mode |
| `Shift + Escape` | Passthrough Mode | Toggles PASSTHROUGH mode on or off |

***

## Sidebar Focus & Direct Tab Jumping

Mise maintains clean separation between sidebar navigation and active web page interaction:

* **Focus Tab List (`s`)**: In NORMAL mode, press **s** to move keyboard focus directly into the vertical tab list (`#TabList`).
* **Focus Navigation Bar (`Ctrl + Tab`)**: Press **Ctrl + Tab** to focus the sidebar navigation buttons (Back, Forward, New Tab, Split View, Dashboard) without triggering tab number badges. Press **Down Arrow** or **Tab** to step down into the tab list (`#TabList`).
* **Dynamic Tab Number Badges (`1` to `9`)**: Small index badges (`1` to `9`) appear over tab favicons exclusively when `#TabList` has keyboard focus (for example after pressing **s** or stepping down into the tab list). Holding `Ctrl` or focusing the navigation bar with `Ctrl + Tab` does not display tab number badges.
* **Direct Tab Jumping**: While `#TabList` is focused, press **1** through **9** to jump directly to any numbered tab without waking intermediate tabs into memory.
* **Non-Disruptive Cursor Navigation**: Moving with **j** / **k** or **Down** / **Up** moves the cursor highlight across tabs without waking sleeping tabs into memory. Press **Enter**, **Space**, or **l** / **Right** to activate the highlighted tab.
* **Return to Page (`Ctrl + W` / `Escape`)**: Press **Ctrl + W** or **Escape** to return keyboard focus directly to the active webview, collapsing an unpinned sidebar back to the 36px strip.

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

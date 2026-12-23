# Layout, Tabs & Split View

Mise Browser keeps web content free of floating chrome whilst giving you fast control over the vertical sidebar, pinned tabs, split panes, reading mode, and viewport scaling.

***

## Auto-Collapsing Vertical Sidebar (`36px` Strip)

To dedicate maximum horizontal screen real estate to web content, Mise features an auto-collapsible vertical sidebar:

* **Compact 36px Strip**: In its default collapsed state, the sidebar shrinks to a 36px icon bar displaying only your custom workspace glyph badge (tinted in your container's custom accent colour) and crisp tab favicons. Instant peripheral visual identity ensures you always know which container is active.
* **Smooth Flyout on Hover**: Moving your mouse pointer over the 36px strip smoothly expands the sidebar to its configured width (default 260px) as an overlay flyout with drop shadow. Because this expands as an overlay, the active webview never resizes, preventing GPU lag and page reflows.
* **Keyboard Expansion & Focus**: Press **Ctrl + Shift + Z** to toggle sidebar expansion. Press **z** in NORMAL mode (or inside `#TabList`) to toggle full Zen Mode and hide the sidebar completely. Press **s** in NORMAL mode to focus the tab list (`#TabList`) directly, or press **Ctrl + Tab** to focus the sidebar navigation buttons (and press **Down Arrow** or **Tab** to move into `#TabList`). Pressing **Escape** or **Ctrl + W** collapses an unpinned sidebar smoothly back to the 36px strip and returns focus to the active webview.
* **Pinning**: Click the pin icon button at the bottom of the sidebar, toggle **Auto-Collapse Sidebar** in Preferences (**Ctrl + H**), or run **Pin / Unpin Sidebar** in the Command Palette to pin the sidebar permanently open at its configured width (default 260px).
* **Drag to Resize**: Drag the right edge of the expanded sidebar to adjust its width between 180px and 420px (capped at 40% of narrow viewports). Double-click the resize edge or run **Reset Sidebar Width** in the Command Palette to restore the default 260px.
* **Customisable Navigation Strips**: Configure which buttons appear in the Top and Bottom sidebar strips under **Preferences -> Sidebar Buttons** (see [Sidebar Settings](/guide/sidebar-settings)).
* **Desktop Transparency & Optional Blur**: Lowering **Sidebar Opacity** below 100% (down to 5%) in Preferences switches Mise to a transparent, frameless window on restart so the desktop wallpaper and windows behind it show through the sidebar. Backdrop blur can be toggled independently via **Sidebar Backdrop Blur** (and paired with native compositor blur such as Hyprland window rules).
* **Seasonal Visuals**: Configurable under **Preferences -> Appearance & Visual Theme** (`Auto (by date)`, `Christmas`, or `Off`). During the Christmas window (1 December to 6 January) or when manually enabled, the sidebar watermark displays a festive Santa-hat variant of the Mise logo, and static frosted snowflakes appear whenever **Sidebar Opacity** is lowered below 100% (hidden when the sidebar is collapsed).

***

## Pinned Tabs & Accidental Closure Guard

Keep vital dashboards, communications, and media tabs protected from accidental closure and easily accessible:

* **Instant Pinning**: Press **F4** (or press **p** in NORMAL mode, or click the pin icon in the tab item) to pin or unpin any tab.
* **Top-Anchored Priority**: Pinned tabs are neatly grouped and anchored at the very top of the active workspace tab list, marked with a distinctive golden pin dot badge.
* **Accidental Closure Guard**: If you press **Ctrl + X** while viewing a pinned tab, Mise blocks closure and displays a status bar warning reminding you that the tab is pinned. This prevents losing ongoing research, active streams, or draft forms.
* **Persistent Pinning**: Pinned tab states persist in `~/.config/mise-browser/session.json` across reboots and window reloads.
* **Compact Rows**: Pinned tabs use tighter row padding than standard tabs to save vertical space whilst keeping tab titles readable.

***

## Renaming Tabs in the Sidebar

Set a custom label on any active tab without interfering with background tab hibernation or page titles:

* **Inline Editing**: Press **F2** (or **R** when `#TabList` has focus), double-click a tab title, right-click a tab for **Rename Tab**, or run **Rename Active Tab** in the Command Palette. Right-clicking an inactive or sleeping tab and choosing **Rename Tab** activates and wakes it before opening the inline input.
* **Resetting**: Submit a blank name, choose **Reset Tab Name** from the right-click menu, or run **Reset Active Tab Name** in the Command Palette to restore the live webpage title.
* **Persistence & Privacy**: Custom titles stay pinned across navigation and hibernation in `~/.config/mise-browser/session.json` (`tab_custom_titles`) and appear in both `#TabList` and the Workspace Dashboard. Custom titles in the **Private** workspace remain strictly in-memory for the session.

***

## Workspace Badges & Favicons

* **Workspace Badges**: The top of the strip displays a compact letter or number badge for the current workspace (such as `W1` or `P`). Clicking the workspace badge opens the Workspace Dashboard (**Ctrl + Shift + W**).
* **Favicons & Indicators**: Each tab renders its website favicon with smart local and remote caching. Sleeping tabs display a subtle moon indicator, while tabs playing audio render a green audio badge.
* **Tab Index Badges (`1` to `9`)**: Small number badges appear over tab favicons exclusively when `#TabList` has keyboard focus (for example via **s** in NORMAL mode), letting you jump directly with keys `1` through `9`.

***

## Dual Split View (Side by Side and Stacked)

For comparing documentation, pull requests, or research sources without tiling window manager complexity, Mise includes a built-in dual split view:

* **Instant Comparison**: Press **Ctrl + Shift + S** (or click the column icon in the sidebar) to split the viewport into two 50% columns side by side.
* **Orientation Toggle**: Right-click the split icon button or execute **Cycle Split View Orientation** in the Command Palette to switch between side by side (vertical columns) and stacked (horizontal rows).
* **Focus Switching**: Press **Ctrl + O** to switch keyboard focus between Pane 1 and Pane 2. The active pane displays an accent focus ring, and its matching sidebar tab is highlighted with a numbered badge (`1` or `2`).
* **Pane Swapping**: Press **Ctrl + \\** to swap the positions of the two open split panes instantly.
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

## Webview Zoom Controls

Scale web content smoothly whilst preserving layout stability:

* **Granular Zoom Scaling**: Press **Ctrl + =** (or hold **Ctrl** whilst rolling the mouse wheel up) to zoom in, scaling content upwards across preset steps up to 500%.
* **Zoom Out**: Press **Ctrl + -** (or hold **Ctrl** whilst rolling the mouse wheel down) to zoom out down to 25%.
* **Zoom Reset**: Press **Ctrl + 0** to restore content magnification to default 100%.
* **Status Feedback**: Each zoom level adjustment displays a non-intrusive status toast confirming the active magnification factor.

***

## Kinetic Smooth Scrolling

Customise page scrolling dynamics for touchpads and precision mice:

* **Toggle in Preferences**: Enable or disable kinetic smooth scrolling under Preferences (**Ctrl + H**) -> **Performance & Engine**.
* **Engine Flag Delegation**: Configures Chromium's internal smooth scrolling flags cleanly, eliminating micro-stutter on high refresh rate displays whilst allowing low-power devices to save compositor cycles.

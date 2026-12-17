# Why Mise Will Not Add Horizontal Tabs: Defending a Single, Clean Layout

Why a seemingly simple toggle to move tabs to the top hides a combinatorial maintenance trap, how `#Sidebar` carries far more than `#TabList`, and why a collapsible, drag-resizable vertical sidebar solves the real problem cleanly.

`Architecture` · `UX Design` · `Layout` · `CSS` · `Electron` · `Mise Browser`

---

## 1. The Problem: "Can We Have Horizontal Tabs?"

Every so often, users coming from Chrome, Firefox, Safari, or Helium ask a reasonable question: *can Mise add an option for horizontal tabs, or Safari-style dynamic tabs at the top of the window?*

The request usually comes from people running Mise on smaller laptop screens or in narrow tiling window manager splits on Hyprland. When horizontal viewport space feels tight, a `260px` vertical sidebar looks like an obvious target to move out of the way.

On the surface, offering a "Tab Bar Layout: Vertical / Horizontal" toggle in Preferences sounds like a friendly, harmless quality-of-life feature.

---

## 2. The Attempted Design: Why It Looks Deceptively Simple

Looking at Mise's DOM structure, horizontal tabs initially appear easy to implement. Almost every module (`factory.js`, `tabOperations.js`, `sleepManager.js`, `guestActions.js`, `darkReader.js`, and `tabStrip.js`) operates on a single `#TabList` element.

When we implemented moveable address bar placement (`address_bar_position`: `bottom`, `top`, `sidebar`), we used single-node DOM reparenting: moving `#AddressBarContainer` between slots without duplicating inputs or rewriting autocomplete logic. In theory, flipping `.main-container` to `flex-direction: column` and `#TabList` to `flex-direction: row` with `flex: 1 1 0%` looks like the same clean pattern.

There are two ways to build it:
1. **Classic horizontal tab bar**: `#TabList` sits in a `36px` to `40px` top strip, whilst `#AddressBarContainer` stays in its `bottom` or `top` slot.
2. **Helium / Safari unified dynamic tabs**: `#AddressBarContainer` morphs into the active tab itself on click or `Ctrl + L`, with `#AddressSuggestions` anchored to a tab that moves and resizes as tabs open and close.

---

## 3. The Hidden Fail: Everything Else Inside the Sidebar

Once you inspect what `#Sidebar` actually contains, the "simple CSS flip" unravels quickly. `#Sidebar` is not just a tab list; it is the browser's entire control column:

* `#WindowControls` (minimise, maximise, close buttons for non-tiling desktops)
* `#WorkspaceHeader` (active workspace badge and label)
* `.nav-action-layout` (back, forward, new tab, split view, workspace dashboard)
* `#SidebarAddressBarSlot` (when `address_bar_position` is set to `sidebar`)
* `#TabList` (with per-tab index, sleep, pin, audio, shield, and split-pane badges)
* `#SidebarClock` (date and time widget)
* `.bottom-theme-layout` (6 to 7 utility buttons)

Shoving all of this into a single horizontal top bar creates immediate friction across every subsystem:

1. **A Combinatorial State Matrix**: Every UI change would now need testing across tab orientation (`vertical` vs `horizontal`), `address_bar_position` (`bottom`, `top`, `sidebar`), `sidebar-auto-collapse`, `zen-mode`, `light-mode`, `#WindowControls`, and `split-view`.
2. **Per-Tab Badge Crowding**: Vertical rows easily fit favicons alongside sleep, pin, audio, and shield badges. Narrow horizontal tabs force you to hide secondary badges on inactive tabs and truncate titles past 10 to 15 tabs.
3. **Keyboard Axis Inversion**: `sidebarController.js` maps `ArrowUp`/`ArrowDown` (and `k`/`j`) to tab traversal and `ArrowLeft`/`ArrowRight` to navigation buttons and webview focus. Horizontal tabs invert those axes, breaking muscle memory.
4. **Horizontal Overflow & Window Dragging**: A horizontal `#TabList` needs wheel-to-horizontal scrolling, `scrollIntoView` alignment, and careful `-webkit-app-region: drag` exclusions on empty strip space so users can still move the window.
5. **Vertical Space Loss**: A top tab bar spends ~`38px` of vertical height (or ~`74px` when stacked with `#TopAddressBar`), which hurts readability on 16:9 laptop displays.

And for the unified Helium/Safari model, embedding `#AddressBarContainer` inside a resizing active tab adds fragile focus, suggestion-dropdown anchoring, and layout-shift edge cases for very little practical gain.

---

## 4. The Architectural Fix: Saying No and Solving the Real Need

The decisive factor is simple: **Mise's sidebar is already collapsible.**

In auto-collapse mode (`Ctrl + Shift + Z`), `#Sidebar` shrinks to a `36px` icon strip and expands smoothly on hover or keyboard focus. On a small screen or tiled window, the sidebar costs `36px` of width, not `260px`, whilst keeping full vertical tab titles, readable badge layouts, and consistent keyboard bindings intact.

Rather than maintaining a second tab orientation that duplicates layout logic and multiplies CSS edge cases, Mise is solving the underlying small-screen and density requests directly within its vertical architecture:

* **Drag to Resize Sidebar**: Replacing fixed `260px` widths with a persisted `--sidebar-width` custom property (`180px` to `420px`) and a slim resize handle on `#Sidebar`.
* **Compact Pinned Tabs**: Tightening `#TabList li.tab-pinned` padding so pinned tabs occupy less vertical space without hiding titles or breaking arrow-key navigation.

Part of building a lean browser is knowing which features to say no to. Keeping one well-engineered vertical sidebar preserves Mise's focus reliability, minimal CSS footprint, and keyboard-first ergonomics.

For details on Mise's existing layout, sidebar modes, and tab controls, see [Layout, Tabs & Split View](/guide/layout-and-tabs).

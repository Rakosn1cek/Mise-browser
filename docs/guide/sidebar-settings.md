# Sidebar Settings

Mise Browser lets you customise both the **Top Navigation Strip** and **Bottom Navigation Strip** in the vertical sidebar (`#Sidebar`). You can add optional utility buttons, move buttons freely between strips, reorder them, or hide buttons you do not need.

Open **Preferences** (`Ctrl + H` or `F1`) and select the **Sidebar Buttons** tab to configure your layout.

---

## Available Buttons (19 Controls)

| Button | Default Location | Purpose |
| :--- | :--- | :--- |
| **Go Back** | Top Strip | Navigate back in the active tab |
| **Go Forward** | Top Strip | Navigate forward in the active tab |
| **New Tab / Navigation** | Top Strip | Open the address bar or a new tab |
| **Toggle Split View** | Top Strip | Toggle dual split view (`Ctrl + Shift + S`; right-click cycles orientation) |
| **Workspaces Dashboard** | Top Strip | Open the Workspace Dashboard |
| **Pin / Auto-Collapse Sidebar** | Bottom Strip | Toggle between 36px auto-collapse and pinned sidebar (`Ctrl + Shift + Z`) |
| **Toggle Reader View** | Bottom Strip | Distil the active article into Reader View (`F9` / `e`) |
| **Toggle Dark Reader** | Bottom Strip | Toggle per-tab Dark Reader filter (`Ctrl + D` / `d`) |
| **Website Dark/Light Theme** | Bottom Strip | Switch preferred website colour scheme |
| **Notifications & Activity** | Bottom Strip | Open Notifications overlay (`Ctrl + Shift + N`; right-click to mute). Auto-hides when unread count is `0` |
| **Preferences & Settings** | Bottom Strip | Open Preferences (`Ctrl + H`) |
| **Reload Active Tab** | Available | Reload the active tab (`Ctrl + R` / `r`) |
| **Bookmarks** | Available | Open Bookmarks & Quickmarks (`Ctrl + Shift + B`) |
| **History** | Available | Open browsing history (`Ctrl + Y`) |
| **Quick Notes** | Available | Open Quick Notes & reminders (`Ctrl + N`) |
| **Downloads Shelf** | Available | Toggle the Downloads shelf (`Ctrl + Shift + D`) |
| **Command Centre** | Available | Open the Command Palette (`Ctrl + P`) |
| **Toggle Zen Mode** | Available | Hide the sidebar for distraction-free reading (`z`) |
| **Toggle TUI Mode** | Available | Switch the active tab to terminal-style text mode (`F8`) |

> [!NOTE]
> The **Update Indicator** button remains system-managed in the bottom strip and appears automatically only when a new Mise Browser update is available.

---

## Auto-Hiding Notifications Button

When **Notifications & Activity** is placed in either strip, it automatically hides when there are zero unread notifications so the sidebar stays uncluttered. As soon as a new unread notification arrives, the bell icon reappears with its unread state.

If you remove **Notifications & Activity** from both strips, it stays hidden even when new notifications arrive; you can still open the Notifications overlay anytime with `Ctrl + Shift + N`.

---

## Flexible Single-Row Floating Overlay Strips

Both navigation strips keep a compact single-row height by default so your tab list never shifts:

- **Overflow Indicator (`+N`)**: When a strip holds more buttons than fit on one row, a `+N` badge appears at the trailing edge.
- **Hover / Focus Expansion**: Hovering over or tabbing into a strip with overflow smoothly expands the Top strip downward and the Bottom strip upward as a floating overlay above `#TabList`.
- **Empty Strips**: If you remove every button from a strip, that strip collapses cleanly to zero height.
- **36px Auto-Collapse Anchor**: In auto-collapse mode, the collapsed bottom strip shows **Pin / Auto-Collapse Sidebar** if present in the bottom strip, or falls back to the first visible button in the bottom strip.

---

## Editing with Mouse or Keyboard

Inside **Preferences -> Sidebar Buttons**:

- **Drag-and-Drop**: Drag any button card between **Available Buttons**, **Top Navigation Strip**, and **Bottom Navigation Strip**, or drop onto another button in a strip to reorder it.
- **Keyboard Selection**: Use `Arrow` keys or Vim keys (`h`, `j`, `k`, `l`) to move selection within and across boxes.
- **Keyboard Move & Reorder**:
  - `Shift + ArrowRight` / `Shift + L`: Add the selected available button to the active strip.
  - `Shift + ArrowLeft` / `Shift + H`, `Delete`, or `Backspace`: Hide the selected strip button back to **Available Buttons**.
  - `Shift + ArrowUp` / `Shift + K` and `Shift + ArrowDown` / `Shift + J`: Reorder a button within its strip (or cross between the Top and Bottom strips).
  - `Enter` or `Space`: Quick-add an available button to the active strip.
- **Hiding Preferences**: You may hide every button, including **Preferences & Settings**. When **Preferences & Settings** is hidden from both strips, a reminder banner notes that `Ctrl + H` and `F1` still open Preferences.

---

## Configuration Storage

Your layout is saved live under `sidebar_buttons` in `~/.config/mise-browser/config.json`:

```json
"sidebar_buttons": {
    "top": ["back", "forward", "new-tab", "split-view", "workspaces"],
    "bottom": ["pin-sidebar", "reader-view", "dark-reader", "website-theme", "notifications", "preferences"]
}
```

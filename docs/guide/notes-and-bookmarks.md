# Notes, Bookmarks & Quickmarks

Mise incorporates productivity utilities directly into the browser, saving all data as plain text and JSON files in your local user configuration directory.

---

## Notes and Reminders (`Ctrl + N`)

![Mise Browser Markdown Quick Notes](/screenshots/notes.webp)

Mise includes a local-first **Notes and Reminders** file manager overlay backed strictly by plain files in your user configuration directory, with zero cloud sync or external network transmission:

- Press **Ctrl + N** to open or close the Notes and Reminders manager.
- **Directory-Backed Tabs**: Switch between **Notes** (`~/.config/mise-browser/notes/`) and **Reminders** (`~/.config/mise-browser/reminders/`) via click or keys `1` and `2`, filter items in real time with `/`, and view live counts in the workspace summary banner. Notes listing caches word counts and previews by `(mtimeMs, size)` and routes routine editor saves through async debounced atomic queues with a synchronous flush on window close and quit.
- **Create Note & Markdown Editor**: Click **Create Note** (or press `n` on the Notes tab) to open a blank Markdown editor. On save (**Ctrl + S** or **Save**), Mise prompts for a file name/title and stores `<Title>.md` locally. Existing notes open in formatted Markdown preview with safe `http://` and `https://` hyperlink sanitisation, press `e` to edit, `Ctrl + E` to preview, and `f` to expand.
- **Legacy Migration**: If an earlier `~/.config/mise-browser/notes.md` file exists, Mise automatically copies its contents into `~/.config/mise-browser/notes/Quick Notes.md` on first access.
- **Create Reminder & Local Scheduler**: Click **Create Reminder** to open a compact modal with **Name of Reminder**, a **Message** text box, and a local **Date and Time** picker. A lightweight main-process scheduler checks due reminders every 30 seconds, fires native desktop notifications, logs entries in the **Notifications & Activity** overlay (`Ctrl + Shift + N`), and displays a centred, persistent alert modal in the browser until you dismiss it or jump to Reminders. Overdue reminders surface on startup and remain marked **Done** once triggered until deleted or rescheduled.
- **Export from Reader View (`Ctrl + Shift + E`)**: Distilled Reader View articles and web clippings are saved as new standalone titled Markdown files inside `notes/` (automatically deduplicated if a note with the same title already exists) with source citation details. Reader View exports enforce trusted click gating (`event.isTrusted` on overlay buttons), throttle requests to once every 2 seconds per webview, bound article payloads (300 character title, 200,000 character body), reject files exceeding 1 MB, and cap standalone clippings at 200 files.
- **Save Selected Text to New Note (`Ctrl + Shift + C` or Right-Click -> Save to Notes)**: Highlight any text passage on a web page and press **Ctrl + Shift + C** (or right-click and choose **Save to Notes**). Mise opens the **Notes and Reminders** editor directly with a fresh untitled `.md` note containing the formatted Markdown blockquote, source link, and timestamp, ready to edit and save (`Ctrl + S`).
- **External Note-Taking Integration**: Click the **External** button on any note row or inside the editor to open that `.md` file in your preferred desktop note application (Obsidian, Logseq, Neovim, VS Code) or system default Markdown editor. Custom launch commands can be configured in Preferences. External launches strictly enforce path containment inside `~/.config/mise-browser/notes/` (rejecting path traversal, hidden dotfiles, and control characters).

***

## Bookmarks Manager (`Ctrl + Shift + B`)

The Bookmarks overlay allows you to manage saved links with full keyboard navigation:

- Press **Ctrl + Shift + B** to toggle the Bookmarks Manager.
- **Add Bookmark**: Press **Ctrl + Shift + A** while viewing any page to save the current URL into your bookmarks collection.
- **Fuzzy Search**: Start typing inside the overlay to filter bookmarks dynamically.
- **Open Bookmark**: Use the arrow keys to highlight a bookmark and press **Enter** to open it (targets are validated against safe web protocols before opening).
- **Delete Bookmark**: Highlight a bookmark and press **Delete** to remove it from your collection.
- **Safety Validation**: Bookmark links are strictly validated against `isSafeTabUrl`. Disallowed protocols (such as `file:`, `javascript:`, or `data:`) are rejected to prevent unmediated local file loading.
- Bookmarks are stored in:
  ```text
  ~/.config/mise-browser/bookmarks.json
  ```

---

## Quickmarks (Single-Key Fast Jump)

Quickmarks provide instantaneous, single-key bookmarking inspired by Vim and window managers:

### 1. Setting a Quickmark
- While on any page, press **Ctrl + Shift + Q**.
- An indicator prompt asks for a key binding.
- Press any single alphanumeric key (for example, `g` for GitHub or `r` for Reddit).
- The current URL is permanently bound to that key.

### 2. Jumping to a Quickmark
- From anywhere in the browser, press **Ctrl + J**.
- Press the assigned letter key (e.g. `g`).
- Mise instantly navigates your active tab to the bound URL.
- **Safety Validation**: Both quickmark assignment and jump navigation enforce strict `isSafeTabUrl` checks. Only safe `http:` and `https:` URLs are stored or opened, preventing dangerous local schemes (`file:`, `javascript:`, `about:blank`) from being persisted or spawned into tabs.

Quickmarks are saved in:
```text
~/.config/mise-browser/quickmarks.json
```

---

## Actionable History Overlay (`Ctrl + Shift + H`)

![Mise Browser Actionable History Overlay](/screenshots/history.webp)

- Press **Ctrl + Shift + H** to open the History overlay.
- Search through your browsing history in real time.
- Press **Enter** on any result to open the page.
- Press **x** or **Delete** (or click the row trash icon) to remove a single history entry, or click **Purge History** to wipe all stored history records from `history.json`.
- Toggle **Keep History** in Preferences (**Privacy & Protection**) at any time to pause recording future visits without losing existing entries. History is never recorded in the **Private** workspace or ephemeral **Glance** preview windows.

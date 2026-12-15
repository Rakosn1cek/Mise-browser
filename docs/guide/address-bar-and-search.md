# Address Bar, Search & Calculator

Mise Browser places its omnibar in the bottom status bar (`#StatusBar`) by default, and lets you move it to the top of the viewport or into the vertical sidebar (`Appearance & Visual Theme` in Preferences, or `Cycle Address Bar Placement` in the Command Palette) alongside an offline New Tab Deck so navigation, search aliases, and quick calculations stay fast and keyboard-driven.

***

## Zen Bento New Tab Deck (`Ctrl + T` / `t`)

Opening a new tab via **Ctrl + T** (or **t** in NORMAL mode) loads the offline Zen Bento New Tab Deck (`assets/newtab.html`), designed with zero external network requests and full Tokyo Night dark/light theme parity:

* **Workspace Hero & Omni-Jump Input**: Displays the active workspace glyph and title above a central jump bar. Submitting a query navigates directly, typing `/` opens the Command Palette, and pressing **ArrowDown** or **Tab** hands focus off to the bottom status bar autocomplete.
* **Workspace Context Telemetry**: Shows live container partition status, sleeping tab count, estimated memory saved, and cookie isolation state.
* **Quick Actions & Keyboard Powers**: Provides clickable shortcuts for Notes (`Ctrl+N`), Split View (`Ctrl+Shift+S`), Bookmarks (`Ctrl+Shift+B`), and Workspace Dashboard (`Ctrl+Shift+W`), alongside platform-aware keycaps (`⌘`/`⌥`/`⇧` on macOS and `Ctrl`/`Alt`/`Shift` on Linux and Windows).
* **Search Bangs & Calculator Prefixes**: Offers instant click-to-prefill pills for `@ddg`, `@gh`, `@arch`, `@w`, and inline calculations (`=`).

***

## Address Bar Placement & Navigation (`Ctrl + L` / `o`)

Press **Ctrl + L** or **o** at any time to focus the address bar (whether placed in the **Bottom (Status Bar)**, **Top** viewport strip, or **Sidebar**):

* **Flexible Placement**: Switch between **Bottom (Status Bar)**, **Top**, and **Sidebar** in **Preferences -> Appearance & Visual Theme** (`Address Bar Placement`) or via **Cycle Address Bar Placement** in the Command Palette (`Ctrl + P`). Hiding the status bar (`Ctrl + /`) also hides the **Top** address bar for a clutter-free webview, whilst **Ctrl + L** temporarily reveals it when needed.
* **Smart Autocomplete Direction**: Suggestions expand upwards when the address bar is in the bottom status bar, and downwards when placed at the top or in the sidebar. In auto-collapsed sidebar mode, pressing **Ctrl + L** temporarily expands the sidebar whilst typing and collapses it on dismiss.

* **Direct Navigation**: Type any full or partial URL and press **Enter**. Upon navigation, keyboard focus immediately returns to the guest webview so Vim normal mode shortcuts (`f`, `j`, `k`, `r`, etc.) are active immediately without requiring a manual mouse click.
* **Live Search Autocomplete**: As you type, Mise queries your browsing history and active bookmarks live. Use the **Up** and **Down** arrow keys to select a suggestion and press **Enter**. Suggestions expand smoothly upwards above the status bar.
* **Direct Calculator**: Type any arithmetic expression (e.g. `240 * 1.2`, `15% of 200`, `sqrt(144)`) to compute the answer live in the upward dropdown menu. Press **Enter** to copy the answer to your clipboard, or press the **Down Arrow** or **Tab** to put the result into the address bar and continue calculating.
* **DuckDuckGo Bangs**: Type any DuckDuckGo bang (e.g. `!w Arch Linux`, `!gh MiseBrowser`, `!yt ambient`) to route directly to thousands of external search destinations.
* **Workspace Switching**: Type `ws` followed by a workspace name (e.g. `ws work`) to switch workspaces instantly from the address bar.
* **Terminal Execution Handshake**: Type terminal commands directly (e.g. `pacman -Syu`, `btop`, `git status`) or with explicit prefixes (`$`, `>`, `:sh`, `term`). High-risk system calls (`sudo`, `curl`, `wget`) and script files (`.sh`, `.py`, etc.) are sanitised against pastejacking, staged cleanly onto your clipboard (replacing legacy `oversight` auto-prefixing alongside native **Mise Sentinel**), and an external terminal is spawned for deliberate pasting.
* **Local File Containment**: Entering local file paths (starting with `/` or `file://`) is restricted to valid PDF documents by default, automatically mediating them through the offline PDF viewer (unless optional local document viewing is enabled in Preferences). Navigation to arbitrary local file paths is blocked with a status bar alert to protect system security.
* **Site Certificate Inspection (`Ctrl + Shift + K`)**: The wide address bar stays clean and uncluttered; click the connection security badge (`HTTPS`, `LOCAL TLS`, `TLS EXCEPTION`, `HTTP`) on the right side of the status bar or press **Ctrl + Shift + K** to inspect the site's X.509 certificate, issuer chain, and live TLS state.
* Press **Escape** to blur the address bar, dismiss suggestions, and return focus directly to the active web page.

***

## DuckDuckGo Bang Redirection

![DuckDuckGo Bangs and Address Bar Calculator](/screenshots/preferences-5.webp)

Mise supports over 13,500 DuckDuckGo bangs directly from the status bar address bar. Bangs route queries directly to the target website:

* `!w Arch Linux`: Redirects directly to the Arch Linux article on Wikipedia.
* `!gh MiseBrowser`: Redirects directly to GitHub repository search.
* `!yt lo-fi`: Redirects directly to YouTube video search.
* `!a NetworkManager`: Redirects directly to the ArchWiki page.
* `!so promises`: Redirects directly to Stack Overflow.

Popular bangs display rich destination badges in the autocomplete dropdown. You can place the bang at the beginning or end of your query (e.g. `!w Arch Linux` or `Arch Linux !w`).

***

## Search Engine Aliases & Custom Engines

In addition to DuckDuckGo bangs, Mise includes native search engine prefixes that execute instantly without redirect delays. Prefix any query with a shorthand alias in the status bar address bar (**Ctrl + L** or **o**):

| Shorthand Alias | Search Destination | Example Query |
| :--- | :--- | :--- |
| `g <query>` | Google Search | `g linux kernel archives` |
| `ddg <query>` | DuckDuckGo | `ddg rust async tutorial` |
| `yt <query>` | YouTube Search | `yt ambient coding music` |
| `gh <query>` | GitHub Repository Search | `gh electron` |
| `a <query>` | Arch Linux Wiki | `a hyprland config` |
| `aur <query>` | Arch User Repository | `aur mise-browser-bin` |
| `pkg <query>` | Arch Linux Package Search | `pkg neovim` |
| `so <query>` | StackOverflow | `so javascript closures` |
| `r <query>` | Reddit Search | `r archlinux` |
| `sp <query>` | Startpage Search | `sp private search` |
| `b <query>` | Brave Search | `b web standards` |
| `k <query>` | Kagi Search | `k technical docs` |
| `bi <query>` | Bing Search | `bi arch linux` |
| `ya <query>` | Yandex Search | `ya tokyo night` |

If no alias is entered, Mise uses your configured default search engine set in Preferences (**Ctrl + H**).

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

***

## Live Address Bar Calculator

The address bar includes a built-in mathematical expression evaluator that runs completely locally without external network requests:

* **Basic Arithmetic**: `240 * 1.2`, `(100 + 25) / 5`, `150 - 45`
* **Powers & Roots**: `2^10`, `sqrt(144)`, `cbrt(27)`
* **Percentages**: `15% of 200`, `25% * 80`
* **Trigonometry & Logarithms**: `sin(0)`, `cos(pi)`, `log2(256)`, `log10(1000)`
* **Constants**: `pi`, `e`

Selecting the calculator result copies the computed value to your system clipboard and displays a status bar confirmation.

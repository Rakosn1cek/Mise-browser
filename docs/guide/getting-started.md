# Overview & Philosophy

Mise Browser is a personal, keyboard-centric web browser designed specifically for low-power and fanless Linux systems.

The name **Mise** originates from the Czech word for *"mission"* (pronounced roughly as *mee-seh*). It represents the project's core mission: reclaiming the web browser as an intentional, ultra-lean tool built for privacy, focus, and low-resource efficiency rather than an all-consuming operating system of its own.

Typical desktop browsers consume gigabytes of memory across dozens of background processes, producing heat and throttling on fanless hardware. Mise provides an ultra-lean browsing environment by stripping away unnecessary browser overhead while delivering modern privacy isolation, multi-account containers, and complete mouse-free operation.

---

## Design Principles

- **Keyboard First**: Every single feature, tab switch, link click, and setting can be reached without touching a mouse.
- **Resource Respect**: Idle tabs hibernate and detach completely from memory, keeping fanless systems cool and responsive.
- **Strict Privacy Isolation**: Workspaces operate in isolated container partitions. Work and personal profiles never leak cookies or storage.
- **Crash & Session Resilience**: Atomic disk writes, rolling backup journals, and clean-exit sentinels protect active workspaces against power cuts or sudden terminations.
- **Air-Gapped Security**: Untrusted scripts and shell commands are never blindly executed; they pass through clipboard verification.
- **Distro & Shell Agnostic**: Fully integrated with Arch Linux and native terminal emulators while functioning seamlessly across all environments.

---

## Architecture at a Glance

Mise combines the rendering capabilities of Chromium with Electron and native system utilities across clean, decoupled architectural layers:

1. **Main Process (`main.js` & `main/`)**: Efficient lifecycle coordinator (<600 lines) delegating to specialised subsystems: window lifecycle management (`main/windowManager.js`), web contents security and context menus (`main/webContentsPolicy.js`, `main/contextMenus.js`), host/guest IPC enforcement (`main/ipcGuard.js`), system IPC handlers (`main/systemIpc.js`), multi-profile session partitioning (`main/sessionStore.js`, `main/sessionUtils.js`), atomic storage and history journals (`main/storage.js`, `main/notesStore.js`, `main/remindersStore.js`, `main/atomicFile.js`), configuration (`main/config.js`), download shelf monitoring (`main/downloads.js`), secure permissions (`main/permissions.js`), GitHub delta updates (`main/updater.js`), encrypted DNS-over-HTTPS resolution (`main/dohResolver.js`), Threat Shield filtering (`main/threatShield.js`), TLS certificate inspection (`main/certificateInspector.js`), zero-trust translation (`main/translation.js`, `main/translationProviders.js`), media offloading (`main/mediaOffload.js`), Widevine detection (`main/widevine.js`), modular security guards (`main/security/`), and modular user content injection (`main/userContent/`).
2. **Interface Shell & Modular Templates (`index.html` & `templates/`)**: Minimal, lean persistent application shell (182 lines) containing only core structural scaffolding (Sidebar, TabList, StatusBar, webview container, and download shelf). All 15 overlay and modal dialogs (Command Palette, Preferences, Workspace Dashboard, Bookmarks, History, Notes & Reminders, Notifications, Task Manager, Diagnostics, Peek Modal, Share Modal, QR Modal, Site Certificate Inspector, Translation Card, and Find Bar) are cleanly extracted into HTML template fragments under `templates/*` and mounted dynamically on demand by `modules/templateLoader.js` with background idle preloading.
3. **Renderer Process (`renderer.js` & `modules/renderer/`)**: Entry orchestrator (<250 lines) coordinating keyboard shortcuts and domain controllers for session hydration (`browserInit.js`), sidebar focus trapping and navigation (`sidebarController.js`), workspace isolation (`workspaceController.js`), themes (`themeController.js`), and in-page find (`pageSearch.js`).
4. **Webview Subsystem (`modules/webview.js` & `modules/webview/`)**: Lean re-export facade (<80 lines) over modular controllers orchestrating sandboxed `<webview>` instances across workspace partitions: DOM factory and lifecycle (`factory.js`), tab strip rendering (`tabStrip.js`), tab spawning, removal, focus and pinning (`tabOperations.js`), vim normal-mode actions and frame navigation (`guestActions.js`), guest lifecycle extensions (`tabLifecycle.js`), memory-saving tab hibernation (`sleepManager.js`), dual-split layouts (`splitView.js`), audio controls (`audioManager.js`), and zoom management (`zoomManager.js`).
5. **Command Palette & Preferences Subsystem (`modules/overlays/` & `modules/`)**: Streamlined Command Palette controller (`modules/overlays/commandPalette.js`, <400 lines) with facade re-exports over the lean command catalog facade (`modules/overlays/commandCatalog.js`, <100 lines) and three domain command modules (`modules/overlays/commands/navigationCommands.js`, `toolsCommands.js`, `systemCommands.js`), Preferences modal controller (`modules/overlays/preferences.js`), webmail URL composer (`modules/emailHandler.js`), and WebRTC IP leak policy controller (`modules/webrtcController.js`).
6. **Style Sheet Subsystem (`style.css` & `styles/`)**: Vanilla CSS modularised into domain-specific sheets (`styles/base.css`, `styles/layout.css`, `styles/sidebar.css`, `styles/statusbar.css`, `styles/components.css`, `styles/overlays.css`, and `styles/overlays/*`) aggregated cleanly via native imports without build tool overhead.
7. **Local Configuration (`~/.config/mise-browser/`)**: Human-readable JSON files and Markdown notes stored safely in your home directory.

---

## First Steps

Once launched, Mise presents a clean, distraction-free window:

![Mise Browser Workspace Welcome Screen](/screenshots/new-workspace.webp)

- Press **Ctrl + L** or **o** to focus the status bar address bar and navigate to any site.
- Press **Ctrl + T** to open a new tab featuring the offline Zen Bento New Tab Deck with live workspace telemetry, quick actions, and search bang shortcuts.
- Press **Ctrl + F** to activate the Link Hints overlay and navigate links using your keyboard.
- Press **Ctrl + P** to bring up the Command Palette for quick access to all browser functions.
- Press **F1**, **Ctrl + H**, or click the gear icon in the sidebar bottom row to view Preferences and customise settings.

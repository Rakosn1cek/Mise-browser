# Terminal Security & Mise Sentinel

Mise includes an air-gapped, clipboard-mediated terminal handshake designed to protect users from malicious web scripts, hidden pastejacking commands, and unverified remote code execution.

> [!NOTE]
> **Transition from Oversight to Mise Sentinel**: Earlier versions of Mise automatically prefixed high-risk terminal commands with `oversight` for use with an external Rust CLI tool. Mise now replaces that workflow with **Mise Sentinel** (`main/sentinel/*`), a local-only static analyser and AST script scanner that inspects downloads, pastes, and gist links against known attack patterns before they touch disk with zero telemetry (enabled by default with zero idle overhead and a clean Preferences opt-out). High-risk commands now stage cleanly onto your clipboard without requiring an external `oversight` binary, whilst users who still invoke `oversight` manually can continue to do so as a standard terminal command.

***

## The Risk of Web Terminal Execution

Many developer documentation sites and tutorials feature one-click terminal commands (such as `curl | bash` or complex setup one-liners). Malicious websites frequently employ pastejacking techniques, injecting invisible newlines or hidden payloads into the system clipboard that execute immediately upon pasting into a terminal window.

***

## How the Clipboard-Mediated Handshake Works

When you select a script or run command within Mise:

1. **Script Extension & Risk Inspection**:
   Mise's internal parser identifies commands containing executable script extensions or high-risk system prefixes:
   ```text
   .sh, .bash, .zsh, .ksh, .fish, .py, .rb, .pl, .lua, .c, .rs, .go, .js, .ts
   sudo, curl, wget, raw web URLs
   ```

2. **Decoupled Clipboard Staging**:
   - Rather than executing the script directly in a background shell process or passing it blindly to a child process, Mise stages the command cleanly onto your system clipboard.
   - To eliminate clipboard pastejacking risks where newline characters trigger immediate command execution upon pasting into a shell, Mise sanitises all terminal command strings via `security.sanitiseTerminalCommand`. All line breaks (`\r\n`, `\n`, `\r`) and null bytes are neutralised into spaces, trailing whitespace is trimmed, and payload length is bounded to 4096 characters.
   - Mise then spawns a fresh, unmanaged, empty terminal instance.

3. **Manual Execution**:
   - Because the terminal opens empty, no code executes automatically.
   - You must deliberately paste the clipboard contents into your terminal prompt and press Enter.

***

## Native Mise Sentinel Security Suite

For full step-by-step instructions, configuration options, keyboard shortcuts, and rule families, see the dedicated [Mise Sentinel Security Suite Guide](/guide/mise-sentinel).

**Mise Sentinel** is Mise's native, local-first security engine running inside an isolated `worker_threads` worker that tears down automatically after 60 seconds of idle time (and incurs zero memory or CPU cost when disabled):

* **Signature & Hash Core**: Linear-time Aho-Corasick byte/YARA-subset matching and streaming SHA-256 hash lookup.
* **Full AST Script Scanner & Deobfuscator**: Structural AST analysis for JavaScript (`acorn` lazy-loaded strictly inside the worker), Shell, PowerShell, and Python, paired with UTF-8 Shannon entropy checks, bounded recursive static deobfuscation, and multi-stage kill-chain scoring.
* **Binary, Document & Container Dissectors**: Inspects ELF/PE/Mach-O/AppImage headers, `.desktop` and `.lnk` shortcuts, polyglots, PDF JavaScript/actions, OLE2/OOXML macros, HTML smuggling, and ZIP/TAR/GZIP/DEB/RPM archives.
* **Active Quarantine Vault**: Moves flagged files atomically into `0o700`/`0o600` storage with POSIX executable bits stripped, whilst keeping Private Mode (`MisePrivateProfile`) strictly in-memory with zero disk writes.
* **Pre-Click Risk Preview (Opt-In)**: When `sentinel_preclick_preview` is enabled in Preferences (`Sentinel`), hovering over a raw or blob link on `github.com`, `raw.githubusercontent.com`, `gitlab.com`, `codeberg.org`, `gist.github.com`, `gist.githubusercontent.com`, or `pastebin.com` for 300 ms triggers a bounded (256 KiB cap), rate-limited (6 requests per minute per host, 10-minute LRU cache) scan and renders a floating risk pill in the trusted host chrome with severity, rule IDs, a 1-line summary, and one-click Security Console inspection. Unconditionally disabled in Private Mode (`MisePrivateProfile`).
* **Supply-Chain & Package-Install Defence**: Inspects `package.json` lifecycle hooks (`preinstall`, `install`, `postinstall`, `prepare`, `preuninstall`) and remote/override dependencies, `requirements.txt` custom index overrides and direct URL/editable paths, `Cargo.toml` external `git`/`path` dependencies and custom `build.rs` overrides, local Damerau-Levenshtein and confusable-character typosquatting across npm/PyPI/crates.io, optional opt-in registry existence/age checks (`sentinel_pkg_intel`, disabled in Private Mode), and `node_modules/` smuggling inside ZIP/TAR/TGZ archives.
* **Explainable Attack-Narrative View**: Deterministically translates kill-chain findings (`KC-001`..`KC-004`) and rule hits into a plain-English 3 to 5 stage story at the top of the Security Console Report pane (and inside Pre-Click Risk Preview tooltips), complete with clickable evidence badges that jump directly to the matched rule and line, plus a human-readable Decoded Layers progression.
* **Sandboxed Dynamic Inspection (AST Sandbox)**: On flagged obfuscated payloads or explicit **"Inspect Dynamically (AST Sandbox)"** clicks in the Security Console, spawns an ephemeral `worker_threads` worker running a zero-execution bounded ESTree AST evaluator (`acorn`) with zero `node:vm` usage, deterministic step/allocation caps (`50,000` steps, `4 MB` allocation cap), `32 MB` / `8 MB` V8 heap limits, and a hard 1.5 s kill timer with zero filesystem, `child_process`, network, or IPC access. Captures runtime `eval`/`Function` assembly (`DYN-001`), outbound `fetch`/`XHR`/`WebSocket` URLs (`DYN-002`), DOM/script injection (`DYN-003`), and WebAssembly instantiation (`DYN-004`), feeding extracted strings back into static scanning and kill-chain correlation.
* **Community Rule Intelligence Network**: Enforces Ed25519 signatures and full rule provenance metadata (`id`, `author`, `createdAt`, `description`, `category`, `falsePositiveNotes`, `testVectors`, `signature`) for signed rule feeds, exposes a **"Feed Audit"** tab in the Security Console, and provides a manual, Private-Mode-blocked **"Submit Rule Candidate"** local PII-scrubbing exporter (redacting home directories, usernames, emails, SSH keys, and API/Bearer tokens before copying JSON or opening a pre-filled GitHub Issue).
* **Sentinel v4 Postures, Cross-Platform Dissectors, DevShield & Local CDR**: Binds `Standard`, `Hardened / Banking`, `Research / Triage`, or `Engineering / Supply-Chain` postures per workspace, adds macOS (`.dmg`, `.pkg`, `osascript`, Gatekeeper bypass) and Windows (`.iso`, `.vhd`/`.vhdx`, `.lnk`, `.bat`/`.cmd`, VBScript, LOLBin) dissectors, audits Arch AUR `PKGBUILD`s, GitHub/GitLab `SHA256SUMS`, and UserScripts, detects live form-skimmers (`SE-013`), sanitises images/SVG/PDFs locally to `.clean.<ext>`, and exports PII-scrubbed Markdown/JSON Audit Receipts.

***

## Supported Input Methods

You can trigger terminal command execution from either primary interface:

1. **Status Bar Address Bar (`Ctrl + L` / `o`)**:
   - Type commands directly (e.g. `pacman -Syu`, `btop`, `git status`).
   - Use explicit shell prefixes: `$ ls -la`, `> btop`, `:sh cargo check`, or `term fastfetch`.
   - Live upward suggestions display a `Run in terminal` option with a dedicated terminal indicator badge.
2. **Command Palette (`Ctrl + P` / `:`)**:
   - Any query not matching an internal Mise command displays a `Run in terminal` fallback action.
   - Pressing Enter or clicking Execute triggers clipboard staging and terminal launching.

***

## Terminal Emulator Detection

Mise detects your host platform and terminal emulator dynamically:

- **Linux**: Respects your `$TERMINAL` environment variable first, then prioritises installed emulators across Wayland and X11:
  `$TERMINAL` -> `kitty` -> `alacritty` -> `foot` -> `ghostty` -> `wezterm` -> `konsole` -> `gnome-terminal` -> `terminator` -> `xfce4-terminal` -> `st` -> `xterm` -> `xdg-terminal-exec`.
- **macOS**: Automatically interfaces with the native `Terminal.app`.
- **Windows**: Prefers `Windows Terminal` (`wt.exe`) with graceful fallback to `cmd.exe`.

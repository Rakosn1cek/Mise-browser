# Scanning, AST Sandbox & Dissectors

Mise Sentinel analyses pasted scripts, remote raw URLs, downloads, documents, and archives locally inside an isolated worker thread.

***

## 1. Scanning Pasted Scripts & Remote URLs

1. Open the Security Console (`#StatusBarSentinel` or Command Palette `Open Mise Sentinel Security Console`) to the **Scanner** tab.
2. **Remote URL**: Paste an HTTPS URL from `github.com`, `raw.githubusercontent.com`, `gitlab.com`, `codeberg.org`, `gist.github.com`, `gist.githubusercontent.com`, or `pastebin.com` and click **Scan URL** (or press `Enter`). Blob links are rewritten to raw endpoints with SSRF guards and a 2 MiB size cap.
3. **Local Snippet**: Paste a script or manifest into **Paste Script or Payload**, set **Filename Hint** (for example `install.sh`, `package.json`, `requirements.txt`, `Cargo.toml`, `PKGBUILD`, `loader.py`), and click **Scan Script** (or press `Ctrl + Enter`).

***

## 2. Pre-Click Risk Preview on Hover

When **Pre-Click Risk Preview on Hover** (`sentinel_preclick_preview`) is enabled:

* Hovering over a raw, blob, or paste link on supported code hosts for **300 ms** triggers a bounded scan (`256 KiB` cap, `6` requests/minute per host, `1` in-flight request maximum, `10`-minute in-memory LRU cache).
* Casual pointer pass-throughs under 300 ms, scrolling, pressing `Escape`, or navigating cancel the check immediately with zero network traffic.
* A floating risk pill appears in the trusted host chrome showing the severity (`Clean`, `Notice`, `Suspicious`, `Danger`), triggered rule IDs, a 1-line Attack Narrative summary, and a one-click **Inspect in Security Console** button.

::: tip ZERO GUEST DOM MUTATION
The Pre-Click Risk Preview pill is driven by Electron's `update-target-url` event inside the trusted host chrome, never inside the guest page DOM, preventing hostile pages from spoofing or tampering with verdicts.
:::

***

## 3. Explainable Attack-Narrative View & Decoded Layers

![Mise Sentinel Script Scan Report Example](/screenshots/sentinel-script-scan-example.webp)

When you open a scan report in the **Report** tab:

1. **Verdict Banner**: Displays `CLEAN`, `CAUTION`, or `DANGER` alongside the `0` to `100` risk score.
2. **Attack Narrative Card**: Translates findings into up to 5 plain-English stages (`Staging or Obfuscation`, `Remote Fetch`, `Permission Change or Execution`, `Persistence or Credential Access`, `Anti-Forensics or Exfiltration`).
3. **Evidence Badges**: Click any rule badge (for example `SH-008 L3`) in a narrative step to jump directly to and highlight that finding in the findings list. Kill-chain findings also list the concrete contributing rule IDs, line numbers, and matched script lines under **Matched Evidence**.
4. **Decoded Layers Story**: Lists each unwrapped obfuscation layer on its own line with its encoding method, source line, byte size, and plain-English summary (indenting nested `->` layers only when one payload decodes inside another). Toggle **Decoded Layers (`l`)** to inspect the decoded text.

| Key | Action in Report View |
| :--- | :--- |
| `j` / `ArrowDown` | Select next finding |
| `k` / `ArrowUp` | Select previous finding |
| `s` | Mute or unmute (suppress) the selected rule ID |
| `l` | Toggle the **Decoded Layers** panel |
| `q` / `Escape` | Close the Security Console |

***

## 4. Sandboxed Dynamic Inspection (AST Sandbox)

To catch runtime-assembled payloads (such as `'fe' + 'tch'`) that evade static AST rules without executing untrusted code in V8:

1. Paste the script in the **Scanner** tab and click **Inspect Dynamically (AST Sandbox)**.
2. Sentinel spawns an ephemeral `worker_threads` worker running a zero-execution bounded ESTree AST evaluator (`acorn`) over isolated `Map`-backed environments, with zero `node:vm` usage. Deterministic interpreter caps (`50,000` steps, `4 MB` allocation cap, `32` call-depth limit) sit inside `32 MB` / `8 MB` V8 heap caps and a hard **1.5 s** kill timer (`worker.terminate()`).
3. Instrumented stubs capture runtime `eval`/`Function` assembly (`DYN-001`), outbound `fetch`/`XHR`/`WebSocket` URLs (`DYN-002`), DOM/script injection (`DYN-003`), and WebAssembly instantiation (`DYN-004`), feeding extracted strings back into static scanning and kill-chain correlation.

::: warning ZERO-EXECUTION ISOLATION BOUNDARY
The AST sandbox never compiles or executes untrusted JavaScript in V8 (`node:vm` is not used) and has zero filesystem, `child_process`, network, or Electron IPC access. Infinite loops and memory bombs are halted cleanly within deterministic step, allocation, and 1.5 s bounds.
:::

***

## 5. Cross-Platform macOS & Windows Dissectors

Sentinel inspects macOS and Windows infection containers and scripts 100% locally with strict byte bounds:

* **macOS Containers & Lures (`SENTINEL-MAC-001` to `006`)**: Inspects `.dmg` (`koly` trailer) and `.pkg` (XAR TOC `preinstall`/`postinstall` scripts), flags Gatekeeper quarantine removal (`xattr -d com.apple.quarantine`, `spctl --master-disable`), extracts `osascript` / `do shell script` payloads, and catches AMOS-style hidden password prompts and Keychain staging.
* **Windows MotW-Bypass Containers & `.lnk` Auditing (`SENTINEL-WIN-001` to `006`)**: Parses ISO 9660 (`CD001`) directory trees and VHD/VHDX (`conectix`/`vhdxfile`) containers for embedded executables and double-extension lures, and audits `.lnk` shortcuts for remote UNC/WebDAV paths, hidden `ShowCommand` flags, and spoofed document/system icons.
* **Windows Script Deobfuscation (`SENTINEL-WIN-007` to `012`)**: Statically unwraps `.bat`/`.cmd` caret (`^`) and `%VAR:~start,len%` substring obfuscation, detects Windows LOLBin cradles (`mshta`, `rundll32`, `regsvr32`, `bitsadmin`, `certutil`, `msiexec`, `wmic`), and analyses VBScript/WSF `WScript.Shell`, `XMLHTTP`/`ADODB.Stream`, `Chr()`, and `StrReverse()` payloads.

***

## 6. Active Quarantine Vault

* Downloads rated `Danger` with **Auto-Quarantine** enabled are atomically moved to `~/.config/mise-browser/quarantine/` with `0o700`/`0o600` permissions and executable bits stripped.
* In Private Mode (`MisePrivateProfile`), quarantine remains strictly in memory with zero disk writes.
* Use the **Quarantine Vault** tab to **Inspect Report**, **Restore to Downloads** (with confirmation), **Sanitise Clean Copy** (for supported image/SVG/PDF formats), or **Delete Permanently**.

***

## 7. Local CDR Download Sanitiser

Mise Sentinel includes a zero-dependency local Content Disarm and Reconstruction (CDR) sanitiser (`main/sentinel/cdr/sanitiser.js`) that strips active payloads and hidden metadata into an atomic `0o600` `.clean.<ext>` copy without mutating the original or quarantined file:

* **Images (JPEG, PNG, WebP)**: Strips EXIF, GPS, XMP, and comment/text chunks (`APP1`..`APP15`/`COM`, `eXIf`/`tEXt`/`iTXt`/`zTXt`/`tIME`, `EXIF`/`XMP `) plus trailing polyglot bytes, and clears `VP8X` metadata flags.
* **SVG**: Performs multi-pass disarming of `<script>`, `<foreignObject>`, `<iframe>`, `<object>`, `<embed>`, `<applet>`, `<!DOCTYPE>`, `<!ENTITY>`, inline `on*` event handlers, `javascript:`/`vbscript:`/`data:` URIs, and CSS `@import` rules while preserving vector geometry.
* **PDF**: Performs byte-preserving, equal-length key neutralisation for `/JavaScript`, `/JS`, `/OpenAction`, `/Launch`, `/AA`, `/RichMedia`, `/SubmitForm`, `/ImportData`, and `/EmbeddedFile` so `xref` byte offsets remain intact.
* **Where to Trigger**: Click **Sanitise Copy** on supported download chips or **Sanitise Clean Copy** in the **Quarantine Vault** tab (Private Mode requires explicit user confirmation before writing to disk).

***

## Related Sentinel Pages

* [Overview & Setup](/guide/mise-sentinel)
* [DevShield & Supply-Chain](/guide/sentinel-devshield)
* [Social Guard & Form-Skimmer](/guide/sentinel-social-guard)
* [Signed Feeds & Community](/guide/sentinel-feeds-and-community)

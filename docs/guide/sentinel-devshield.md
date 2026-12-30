# DevShield & Supply-Chain Defence

Mise Sentinel automatically inspects package manifests, Arch Linux AUR build scripts, release checksums, and UserScripts before malicious code reaches your terminal or browser profile.

***

## 1. Package Manifest & Archive Inspection

Sentinel inspects manifests whether pasted into the Scanner, previewed on hover, or embedded inside ZIP/TAR/TGZ archives:

* **`package.json`**: Audits `preinstall`, `install`, `postinstall`, `prepare`, `preuninstall`, `prepublish`, and `prepublishOnly` scripts (`SC-001`, `SC-002`, `SC-004`), flags remote URL/VCS/local dependencies (`SC-003`), and checks `overrides`/`resolutions` URLs (`SC-004`).
* **`requirements.txt`**: Flags direct URLs and VCS links (`SC-005`), editable/local paths (`SC-006`), and custom index overrides like `--extra-index-url` or `--trusted-host` (`SC-007`).
* **`Cargo.toml`**: Flags external `git` and non-workspace `path` dependencies (`SC-008`) and custom `build.rs` scripts (`SC-009`).
* **Typosquatting Detection**: Local Damerau-Levenshtein (distance 1 to 2) and confusable-character checks across bundled npm, PyPI, and crates.io catalogues (`SC-010`).
* **Archive `node_modules/` Inspection**: Detects bundled `node_modules/` directories inside archives (`ARC-004`), nested lifecycle hooks, and embedded native binaries or install scripts (`ARC-005`).
* **Opt-In Registry Checks**: When `sentinel_pkg_intel` is enabled (and never in Private Mode), checks `registry.npmjs.org`, `pypi.org`, and `crates.io` for non-existent packages (`SC-011`) and newly published packages under 7 days old (`SC-012`).

***

## 2. Arch Linux AUR `PKGBUILD` & `.install` Dissector

Sentinel natively audits `PKGBUILD` and `.install` files locally (and inside downloaded archives), and can scan open `aur.archlinux.org` package, `PKGBUILD`, or `.install` pages directly via **Right-Click -> Scan This Page with Mise Sentinel**, **Scan Link with Mise Sentinel**, or **Scan Current Page with Mise Sentinel** in the Command Palette (`Ctrl + P`, blocked in Private Mode):

* **`SENTINEL-AUR-001`**: Audits `prepare()`, `build()`, `check()`, and `package()` function bodies through the Shell AST scanner.
* **`SENTINEL-AUR-002`**: Flags `source=()` entries pointing to raw IP addresses, cleartext `http://` endpoints, or URL shorteners.
* **`SENTINEL-AUR-003`**: Flags `'SKIP'` checksums on non-VCS remote tarball or binary downloads (whilst allowing `'SKIP'` on legitimate `git+` / `hg+` / `svn+` VCS sources).
* **`SENTINEL-AUR-004`**: Audits `.install` scriptlet hooks (`pre_install`, `post_install`, `pre_upgrade`, `post_upgrade`) for download cradles or persistence tampering.
* **`SENTINEL-AUR-005`**: Flags `install=` path traversal (`..`, absolute paths, or command substitution).
* **Opt-In AUR RPC Health Checks** (requires `sentinel_pkg_intel`, disabled in Private Mode): Flags orphaned packages (`SENTINEL-INTEL-AUR-001`), packages marked out-of-date (`SENTINEL-INTEL-AUR-002`), and packages with a different maintainer from the original submitter updated within the last 14 days (`SENTINEL-INTEL-AUR-003`), surfacing a direct cgit commit log link for one-click diff review.

***

## 3. GitHub & GitLab Release `SHA256SUMS` Verification

When `sentinel_pkg_intel` (or the **Engineering / Supply-Chain** posture) is enabled and you are **not** in Private Mode:

* Downloads originating from GitHub (`/releases/download/<tag>/<asset>`) or GitLab (`/-/releases/<tag>/downloads/<asset>`) trigger an SSRF-guarded bounded HTTPS lookup (`256 KiB` cap, `8 s` timeout) for sibling `SHA256SUMS.txt`, `SHA256SUMS`, or `<asset>.sha256` files.
* Sentinel streams the local downloaded file to compute its SHA-256 digest in constant memory and compares digests in constant time.
* Verified downloads record `hashVerification.status = 'verified'`; mismatches elevate the download to `Danger` with `SENTINEL-SC-013`.
* In Private Mode (`MisePrivateProfile`), outbound checksum lookups are unconditionally skipped.

***

## 4. UserScript Pre-Flight AST Audit

Before UserScripts in `~/.config/mise-browser/scripts/` run, Sentinel statically audits them with the JavaScript AST scanner and Kill-Chain correlator:

* **`SENTINEL-US-001`**: Flags scripts accessing `document.cookie`, `localStorage`, `sessionStorage`, or password inputs alongside outbound APIs (`GM_xmlhttpRequest`, `fetch`, `navigator.sendBeacon`).
* **`SENTINEL-US-002`**: Flags wildcard `@connect *` paired with dynamic `eval()` or `Function()`.
* **`SENTINEL-US-003`**: Flags wildcard `@match` rules paired with remote `<script>` injection.

***

## Related Sentinel Pages

* [Overview & Setup](/guide/mise-sentinel)
* [Scanning, Sandbox & Dissectors](/guide/sentinel-scanning-and-dissectors)
* [Social Guard & Form-Skimmer](/guide/sentinel-social-guard)
* [Signed Feeds & Community](/guide/sentinel-feeds-and-community)

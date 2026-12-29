# Local-First Browser Security vs. Cloud Safe Browsing: Why Threat Analysis Belongs on Your Machine

Why mainstream cloud reputation checks trade user privacy for convenience, why opaque "AI security" banners mislead users, and how Mise Sentinel delivers deterministic, zero-telemetry defence locally.

`Perspectives` · `Browser Security` · `Mise Sentinel` · `Privacy Architecture` · `Mise Browser`

---

## 1. The Hidden Privacy Cost of Cloud Safe Browsing

Most modern browsers ship with a "safe browsing" toggle enabled out of the box. In exchange for blocking known phishing domains and malicious downloads, the browser hashes URLs, inspects download metadata, or uploads suspicious binaries to a remote vendor cloud for analysis.

Even when vendors anonymise prefixes or batch requests, the architectural premise remains flawed: your browser is reporting what you visit and what you download to someone else's infrastructure. Worse, when a user opens a Private window or works inside a sensitive engineering repository, cloud telemetry becomes an unacceptable leak vector.

Security should not require surrendering browsing privacy to a central server.

---

## 2. The Honest Threat Model

Mainstream security tools frequently overpromise. A green checkmark or a vague "Verified Safe by AI" badge trains users to stop thinking critically.

I built [Mise Sentinel](/guide/mise-sentinel) around an explicit, honest threat model:

* **No false guarantees**: Mise Sentinel never claims an arbitrary script or binary is guaranteed "safe". Clean scans report `"No known threats or suspicious patterns detected."`
* **Explainable verdicts**: Every flag maps to a deterministic rule ID, severity (`Low` to `Critical`), source line, matched snippet, and a plain-English Attack Narrative explaining *why* a payload looks dangerous.
* **Zero runtime AI**: No black-box LLM scores, no cloud inference, and no prompt-injection surface inside the security engine.
* **Zero idle cost**: Sentinel's `worker_threads` analysis engine spawns lazily on the first scan and tears itself down after 60 seconds of inactivity. Turning it off in Preferences leaves zero background threads running.

---

## 3. Deterministic Local Defence Across Every Vector

Keeping threat analysis local does not mean settling for shallow signature matching. Mise Sentinel runs a multi-layer static and structural pipeline directly on your machine:

* **Cross-Platform Dissectors**: Inspects Linux shell scripts, `.desktop` files, and Arch Linux AUR `PKGBUILD` manifests alongside macOS `.dmg`/`.pkg`/`osascript` Gatekeeper-bypass lures and Windows `.iso`/`.vhd`/`.lnk`/LOLBin chains.
* **DevShield & Supply-Chain Protection**: Audits `package.json`, `requirements.txt`, `Cargo.toml`, and third-party UserScripts before execution, and verifies GitHub/GitLab release downloads against sibling `SHA256SUMS` files automatically.
* **Social Guard & Live Form-Skimmer Detection**: Clears ClickFix clipboard cradles before you paste them into a terminal, catches lookalike credential forms, and flags Magecart-style payment skimmers inside the trusted host chrome.
* **Local CDR Sanitisation**: Strips EXIF/GPS metadata from JPEG, PNG, and WebP images, disarms active `<script>` and `javascript:` URIs in SVGs, and neutralises PDF `/JavaScript` and `/OpenAction` dictionaries into a clean `0o600` `.clean.<ext>` copy without touching the original file.
* **Workspace Security Postures**: Binds distinct security postures (`Standard`, `Hardened`, `Research`, `Engineering`) to isolated container workspaces, whilst keeping Private Mode (`MisePrivateProfile`) unconditionally local-only with zero disk quarantine writes and zero outbound lookups.

---

## 4. Ed25519-Signed Offline Feeds Instead of Live Telemetry

To stay current against new ClickFix lures, malicious packages, and malware hashes without phoning home on every page load, Sentinel separates the open-source GPLv3 scanning engine from curated threat definitions.

Threat feeds (`sentinel-feed.json` and `sentinel-feed.sig`) are verified locally using an embedded Ed25519 public key, strict per-rule provenance metadata, and monotonic anti-rollback version checks. Optional online lookups (hash-only reputation, registry intelligence, and Pre-Click Risk Previews) remain **off by default** and are **unconditionally disabled in Private Mode**.

See the [Security Policy](/guide/security-policy) for the complete network egress boundary. Threat analysis belongs on your machine, under your control, with zero silent observers.
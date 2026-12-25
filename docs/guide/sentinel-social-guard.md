# Social Engineering Guard & Live Form-Skimmer Defence

Enable **Social Engineering & ClickFix Clipboard Guard** (`sentinel_social_guard`) in **Preferences > Sentinel** (or choose the **Hardened / Banking** or **Research / Triage** workspace posture) for 100% local, zero-telemetry protection against human-targeted deception.

***

## 1. ClickFix Clipboard Guard (`SENTINEL-SE-001` to `SE-003`)

* Monitors untrusted page clipboard writes (`navigator.clipboard.writeText` and `execCommand('copy')`) for Linux, macOS, and Windows download cradles and obfuscated commands (`curl | sh`, `osascript -e 'do shell script ...'`, `xattr -d com.apple.quarantine`, `mshta`, `regsvr32`, `rundll32`, `msiexec`, `certutil`, `powershell -EncodedCommand`).
* Automatically clears malicious clipboard payloads before you paste them into a terminal and shows a tamper-proof host-chrome coaching card with **Leave Safely** and an explicit single-use **Copy Anyway** override.

***

## 2. Credential & Lookalike Domain Guard (`SENTINEL-SE-004` to `SE-008`)

* Evaluates password, OTP, and payment inputs locally against Punycode/IDN homoglyphs, brand and bookmark lookalikes, cross-origin credential form actions, raw-IP/free-hosting schemes, and unvisited origins.
* Safe in Private Mode (`MisePrivateProfile`) with zero outbound lookups.

***

## 3. BitB & Scareware Trap Detector (`SENTINEL-SE-009` to `SE-011`)

* Detects fake Browser-in-the-Browser (BitB) OAuth overlays, fullscreen dialog/notification scareware bursts, and deceptive browser update lures.
* Provides a one-click **Exit Fullscreen & Close Tab** escape action in the trusted host chrome.

***

## 4. Download Synergy (`SENTINEL-SE-012`)

* Elevates downloads originating from flagged social-engineering pages or using disguised double-extension filenames (such as `invoice.pdf.exe` or `document.pdf.lnk`).

***

## 5. Live Form-Skimmer Heuristic (`SENTINEL-SE-013`)

* Runs 100% locally with zero guest DOM mutation and zero telemetry.
* Flags `POST`, `PUT`, `PATCH`, `sendBeacon`, or sensitive `GET` dispatches sent to an unrelated third-party domain within `2,500 ms` of password or payment-card input, whilst allowing same-site requests and recognised payment processors (`stripe.com`, `paypal.com`, `adyen.com`, `checkout.com`, `klarna.com`, and others).

***

## Related Sentinel Pages

* [Overview & Setup](/guide/mise-sentinel)
* [Scanning, Sandbox & Dissectors](/guide/sentinel-scanning-and-dissectors)
* [DevShield & Supply-Chain](/guide/sentinel-devshield)
* [Signed Feeds & Community](/guide/sentinel-feeds-and-community)

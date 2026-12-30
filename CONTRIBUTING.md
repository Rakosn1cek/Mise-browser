# Contributing to Mise Browser

Thank you for your interest in contributing to Mise Browser! Mise is an independent, keyboard-first web browser built for Linux, macOS, and Windows (including low-resource, fanless Linux hardware and tiling window managers), featuring container isolation, true tab hibernation, and zero background bloat.

To preserve the speed, safety, and minimalism of the project, all contributions are expected to adhere to the guidelines set out below.

***

## 1. Where You Can Help

Contributions of all sizes are welcome, from documentation fixes to security rules and platform polish. Good starting points include:

* **Website Compatibility & Filtering:** Reporting or fixing sites broken by adblock shields, privacy headers, or container authentication flows.
* **Mise Sentinel Rules & Test Fixtures:** Improving local static/dynamic detection heuristics, dissector edge cases, and regression test fixtures.
* **Keyboard UX & Platform Polish:** Refining Wayland/X11, macOS, and Windows behaviour, accessibility, and keyboard shortcuts.
* **Tests & Documentation:** Expanding unit tests under `tests/*.test.js` and improving user or reference guides in `docs/`.
* **Good First Issues:** Browse open tickets labelled [`good first issue`](https://github.com/Rakosn1cek/Mise-browser/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) or [`help wanted`](https://github.com/Rakosn1cek/Mise-browser/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22).

***

## 2. Core Principles

Before proposing features or submitting pull requests, please keep Mise's foundational principles in mind:

* **Low Resource Footprint:** Every feature must respect system resources. Background timers, heavy libraries, and persistent memory allocations are strictly avoided.
* **Keyboard-First Workflow:** Navigation, workspace management, and settings should be fully operable via keyboard shortcuts and modal states (NORMAL, INSERT, PASSTHROUGH).
* **Minimalist Architecture (KISS):** Keep implementations simple and maintainable. Avoid complex abstractions when straightforward web or Electron primitives suffice.
* **Minimal Dependencies:** Avoid introducing new external dependencies. If a new dependency is required, discuss it with the maintainer prior to opening a PR.
* **Strict Privacy & Zero Telemetry:** Mise never collects telemetry, user analytics, or background metrics. User data remains strictly local.

***

## 3. Reporting Issues

Please use the structured GitHub issue forms to report problems:

* **Bug Reports:** Use the [Bug Report Form](.github/ISSUE_TEMPLATE/bug_report.yml) to report crashes, unexpected behaviour, or UI glitches. Please include your distribution, window manager (e.g. Hyprland, Sway, i3), display server (Wayland or X11), and relevant logs from the Diagnostics Hub.
* **Website Breakdowns:** If an external site fails due to adblocking shields, Dark Reader colour inversion, or container authentication loops, submit a [Website Compatibility Report](.github/ISSUE_TEMPLATE/site_compatibility.yml).
* **Feature Proposals:** Submit ideas via the [Feature Request Form](.github/ISSUE_TEMPLATE/feature_request.yml), describing the proposed keyboard workflow and performance considerations.
* **Security Disclosures:** Do not report vulnerabilities publicly. Please refer to the [Security Policy](SECURITY.md) and disclose privately via [GitHub Security Advisories](https://github.com/Rakosn1cek/Mise-browser/security/advisories/new).

***

## 4. Development Setup

### Prerequisites
* Linux (recommended), macOS, or Windows
* Node.js (version 20 LTS or newer)
* npm package manager
* Git

### Local Setup Steps

1. Clone the repository:
   ```bash
   git clone https://github.com/Rakosn1cek/Mise-browser.git
   cd Mise-browser
   ```

2. Install development dependencies:
   ```bash
   npm install
   ```

3. Launch Mise Browser in development mode:
   ```bash
   npm start
   ```

***

## 5. Coding Standards & Style

Contributions must follow these conventions:

* **Language & Runtime:** Pure JavaScript. Frontend browser modules in `modules/` use standard ES modules, cleanly partitioned by an isolated `modules/package.json` (`"type": "module"` boundary) for warning-free testing. Dynamic overlay templates live under `templates/*.html` and are mounted on demand. Node.js backend processes (`main.js`, `main/*.js`, `preload.js`, `security.js`, `keybinds.js`) use standard CommonJS.
* **UK English:** All code comments, documentation, user-facing text, and issue messages must use British English spelling (e.g. `colour`, `customise`, `initialise`, `behaviour`, `optimise`, `sanitised`).
* **Concise Code Notes:** Keep notes within code human-readable, purposeful, and concise. Avoid redundant commentary restating self-explanatory logic.
* **Text Formatting:** Do not use double dashes in text, comments, or documentation files.
* **Security Boundaries:**
  * Webviews must always maintain `contextIsolation: true`, `nodeIntegration: false`, and sandbox protections.
  * IPC messaging must follow existing whitelists in `preload.js` without exposing direct Node.js handles.
  * File and URL inputs must be vetted to prevent scheme traversal or unsanitised execution.
* **AI Assistance Policy:** Review the [AI Policy](AI_POLICY.md). All code submitted must be thoroughly verified, tested on physical hardware, and reviewed by the contributor to ensure it works reliably without security regressions or unintended side effects.

***

## 6. Verification & Testing

Before submitting a Pull Request, verify that your changes meet quality checks:

1. **Syntax Validation & Test Suite:**
   Ensure all modified JavaScript files parse cleanly. Run targeted suites first during iteration (`node tests/<suite>.test.js`), then run the full suite once before opening a PR:
   ```bash
   node -c main.js main/*.js
   node -c renderer.js
   node -c preload.js
   node tests/<suite>.test.js
   npm test
   ```

2. **Documentation Build:**
   If modifying documentation, verify that the VitePress documentation builds cleanly:
   ```bash
   npm run docs:build
   ```

3. **Manual Verification:**
   Test your changes on a physical desktop environment (such as Linux under Wayland or X11) to confirm that layout rendering, keyboard shortcuts, and webview tabs operate properly.

***

## 7. Submitting Pull Requests

1. Create a descriptive feature branch from `main`:
   ```bash
   git checkout -b feat/your-feature-name
   ```

2. Commit your changes using Conventional Commits:
   * `feat:` for new capabilities
   * `fix:` for bug fixes
   * `docs:` for documentation updates
   * `style:` for formatting or visual adjustments
   * `refactor:` for code restructurings
   * `perf:` for performance or memory optimisations
   * `ci:` for continuous integration updates

3. Push your branch and open a Pull Request against `main`. Complete the checklist in the [Pull Request Template](.github/PULL_REQUEST_TEMPLATE.md).

***

## 8. Licensing & Contributor Licence Agreement

Mise Browser and the Mise Sentinel scanning engine are licensed under the GNU General Public Licence v3.0 or later ([LICENSE](LICENSE)).

To support the engine-versus-signed-feed architecture used by Mise Sentinel (where the open-source scanning engine remains under GPLv3 while curated threat signature feeds are distributed as Ed25519-signed bundles), all external Pull Requests and rule candidate submissions are subject to the [Individual Contributor Licence Agreement](CLA.md). Under the CLA:

* You retain copyright to your contributions.
* Your code in the public repository remains available to everyone under GPLv3.
* You grant the maintainer the rights required to include your contributions in official Mise Browser releases and Mise Sentinel signed rule feeds.

***

## 9. Community & Questions

For general discussion, configuration questions, or quick feedback before opening a PR:

* [GitHub Discussions](https://github.com/Rakosn1cek/Mise-browser/discussions)
* [Matrix Community (#mise-browser:matrix.org)](https://matrix.to/#/#mise-browser:matrix.org)
* [Discord](https://discord.gg/zR4H7PNWJu)

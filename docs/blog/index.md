# Mise Browser Blog

Welcome to the Mise Browser technical publication, featuring architectural essays on web ecology and deep-dive engineering post-mortems.

---

## Perspectives & Essays

Commentary on browser culture, trust models, security realities, and deliberate software craftsmanship.

### [Local-First Browser Security vs. Cloud Safe Browsing: Why Threat Analysis Belongs on Your Machine](./local-first-browser-security.md)

Why mainstream cloud reputation checks trade user privacy for convenience, why opaque "AI security" banners mislead users, and how Mise Sentinel delivers deterministic, zero-telemetry defence locally.

`Perspectives` · `Browser Security` · `Mise Sentinel` · `Privacy Architecture` · `Mise Browser`

---

### [The Vault Inside the Attack Surface: Why Mise Deliberately Has No Built-In Password Manager](./why-mise-has-no-password-manager.md)

Why storing credentials inside the software that executes untrusted web code is an architectural contradiction, how infostealers and invisible form scrapers exploit in-browser vaults, and why Mise pairs with dedicated external managers instead.

`Perspectives` · `Open Source` · `Browser Security` · `Privacy Architecture` · `Mise Browser`

---

### [The Illusion of Corporate Safety: The Double Standard Facing Indie Browsers](./the-illusion-of-corporate-safety.md)

Why technical communities extend blind trust to corporate browsers harvesting telemetry while reflexively dismissing auditable indie alternatives, the paradox of third-party extensions, and engineering with discipline in the age of "vibe coding".

`Perspectives` · `Open Source` · `Browser Security` · `Craftsmanship` · `Mise Browser`

---

### [The False Panacea of Encrypted DNS: Why Mise Keeps DNS-over-HTTPS Off by Default](./the-false-panacea-of-encrypted-dns.md)

Why mainstream browsers pushed DoH to centralise query routing, the persistent myth of complete lookup anonymity, and how Mise balances protocol privacy with network sovereignty.

`Perspectives` · `Open Source` · `Browser Security` · `Privacy Architecture` · `Mise Browser`

---

## Engineering Chronicles

Deep dives into the most challenging bugs, feature failures, and architectural lessons encountered during the development of Mise Browser.

Each chronicle follows the development anatomy: **Problem** → **Attempted Solution** → **The Bug / Fail** → **The Architectural Fix**.

### [Building a Zero-Execution JavaScript Sandbox Without node:vm](./zero-execution-js-sandbox.md)

How string concatenation and dynamic `Function` assembly evade static AST scanners, why Node.js `node:vm` is a broken security boundary, and how Mise Sentinel evaluates untrusted scripts inside a zero-execution ESTree interpreter.

`Security Architecture` · `AST Analysis` · `Worker Threads` · `Mise Sentinel` · `Mise Browser`

---

### [Why Mise Will Not Add Horizontal Tabs: Defending a Single, Clean Layout](./why-mise-will-not-add-horizontal-tabs.md)

Why a seemingly simple toggle to move tabs to the top hides a combinatorial maintenance trap, how `#Sidebar` carries far more than `#TabList`, and why a collapsible, drag-resizable vertical sidebar solves the real problem cleanly.

`Architecture` · `UX Design` · `Layout` · `CSS` · `Electron` · `Mise Browser`

---

### [The Webview Focus Limbo: How Out-of-Process Iframes and Display Toggles Stranded Keyboard Input](./the-webview-focus-limbo.md)

How an innocent tab-switching shortcut collided with Chromium out-of-process iframes and Wayland input routing, leaving keyboard focus lost in the void, and why eliminating redundant chords restored architectural purity.

`Keyboard Ergonomics` · `Focus Architecture` · `Process Isolation` · `Wayland` · `Electron` · `Mise Browser`

---

### [The Find-in-Page Focus Trap: Why Modal Navigation and Chromium Search Don't Mix](./the-find-in-page-focus-trap.md)

How a routine text search feature opened a hornet's nest of focus trapping, desktop window manager collisions, and case amnesia, and how Vim SmartCase and disciplined focus handoffs restored mouse-free browsing.

`Keyboard Ergonomics` · `Focus Architecture` · `Vim` · `SmartCase` · `Electron` · `Mise Browser`

---

### [The Ghostery IPC Civil War: Adblocking Across Isolated Partitions](./the-ghostery-ipc-civil-war.md)

How strict multi-account container partitions caused IPC collisions in the adblocking engine, why compiling 150,000 rules froze the user interface, and how off-thread compilation and dynamic hot-swapping restored harmony.

`Content Blocking` · `Chromium Partitions` · `IPC Architecture` · `Worker Threads` · `Electron` · `Mise Browser`

---

### [The Modularisation Minefield: 5 Hidden Traps That Almost Broke the Main Process](./the-modularisation-minefield.md)

Why extracting a monolithic `main.js` into clean subsystems is fraught with runtime hazards: circular dependencies, webview teardown races, IPC friendly fire, and shutdown sentinel corruption.

`Refactoring` · `Process Isolation` · `IPC Architecture` · `Race Conditions` · `Electron` · `Mise Browser`

---

### [The Silent Truncation Trap: How Mid-Write Crashes and Naive Fallbacks Destroyed User Data](./the-silent-truncation-trap.md)

Why direct synchronous file writes and silent default fallbacks caused catastrophic data loss, and how atomic filesystem guarantees and corrupt file snapshotting resolved it.

`Data Integrity` · `Filesystem Architecture` · `Crash Resilience` · `Storage Security` · `Electron`

---

### [The Anatomy of a Leak-Proof Private Workspace: When Toggling State Shatters Process Isolation](./the-anatomy-of-a-leak-proof-private-workspace.md)

Why toggling private mode across persistent workspaces was an architectural hazard, how remote favicon lookups leaked host requests, and how a dedicated volatile workspace restored true privacy.

`Privacy` · `Chromium Partitions` · `Process Isolation` · `Session Security` · `Electron`

---

### [From 2,000 Lines of Spaghetti to Clean Orchestration: Taming the Electron Main Process](./taming-the-electron-main-process.md)

How rapid prototyping turned `main.js` into a 2,100-line monolith, why shared mutable scope threatens browser stability, and how a disciplined six-phase modularisation protocol reduced technical debt without breaking tab hibernation or session state.

`Architecture` · `Refactoring` · `Process Isolation` · `Testing` · `Electron` · `Mise Browser`

---

### [The Awakening Cascade: How Naive Tab Traversal Defeated Tab Hibernation](./tab-traversal-awakening-cascade.md)

How linear keyboard navigation secretly allocated hundreds of megabytes of RAM, why scrolling past sleeping tabs broke process isolation, and how decoupled roving cursors and direct random-access tab jumping restored true memory efficiency.

`Memory Optimisation` · `Keyboard Ergonomics` · `State Architecture` · `Tab Hibernation` · `Electron`

---

### [The Dark Reader Dilemma: Taming Navigation Amnesia, Picture Inversion, and Blend Mode Blackouts](./dark-reader-navigation-persistence.md)

How transient Chromium frames wiped injected stylesheets on redirect, why responsive picture tags and blend modes turned product photos into black voids, and how lifecycle-aware state restored seamless dark mode.

`CSS Filters` · `Dark Reader` · `Lifecycle Architecture` · `Chromium` · `Electron`

---

### [The Blind Spot in the Browser: Conquering Shadow DOM and the 144-Key Limit in Link Hints](./shadow-dom-link-hints.md)

How Web Components hid navigation links from query selectors, why hardcoded 2-letter permutations created silent key collisions, and how recursive shadow tree crawling restored mouse-free navigation.

`DOM` · `Web Components` · `Keyboard Navigation` · `Link Hints` · `Vim`

---

### [The Accidental Resurrection: How Closing a Tab Defeated Tab Hibernation](./accidental-tab-resurrection.md)

How a naive index decrement broke tab closure ergonomics, why sleeping background tabs were silently woken into memory, and how Most Recently Used (MRU) lifecycle awareness restored efficiency.

`Tab Management` · `Memory Optimisation` · `State Architecture` · `Ergonomics` · `Electron`

---

### [The Google Auth Botguard Saga: The rrk=46 Riddle and Poisoned Cookies](./google-auth-rrk46-botguard.md)

How an attempt to sign into Gmail in an isolated container led down a rabbit hole of Botguard detection, User-Agent traps, and self-perpetuating cookie poisoning.

`Security` · `Authentication` · `Chromium` · `Electron`

---

### [The Shadow DOM Keyboard Trap: When Reddit Swallowed My Vim Keys](./shadow-dom-keyboard-trap.md)

How modal keyboard shortcuts broke inside modern Web Components, why `document.activeElement` lied to me, and how deep shadow root penetration restored keyboard control.

`DOM` · `Web Components` · `Keyboard Navigation` · `Vim`

---

### [The "Zero-RAM" Tab Hibernation Myth: Why Sleeping Tabs Still Cost 40-90MB](./tab-hibernation-zero-ram-myth.md)

How chasing zero memory usage broke tabs with the `about:blank` amnesia trap, why Chromium partition sessions retain 40-90MB of RAM, and the pragmatic unmounting architecture that slashed memory bloat safely.

`Memory Optimisation` · `Chromium` · `Electron` · `Linux` · `Architecture`

---

### Upcoming Chronicles

- **Taming the Userscript Engine: SSRF and DNS Rebinding Defences**  
  Closing critical security holes in `GM_xmlhttpRequest` by enforcing `@connect` rules, private IP blocking, and pre-resolution socket pinning.

- **The Ghost in the CSS: Tracking Pixels in Reader View**  
  How inline CSS background images and SVG containers bypassed DOM distillation and how strict sanitisation closed the leak.

---

### Community & Discussion

Interested in discussing technical architectural decisions, bugs, or upcoming chronicles? Join the conversation on [Reddit (r/mise_browser)](https://www.reddit.com/r/mise_browser/) or connect on [Mastodon (@misebrowser@mastodon.social)](https://mastodon.social/@misebrowser).

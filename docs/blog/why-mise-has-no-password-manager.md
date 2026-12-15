# The Vault Inside the Attack Surface: Why Mise Deliberately Has No Built-In Password Manager

Why storing credentials inside the software that executes untrusted web code is an architectural contradiction, how infostealers and invisible form scrapers exploit in-browser vaults, and why Mise pairs with dedicated external managers instead.

`Perspectives` · `Open Source` · `Browser Security` · `Privacy Architecture` · `Mise Browser`

---

## 1. The Convenience Trap of Mainstream Browsers

Every mainstream browser today ships with a built-in password manager turned on by default. The very first time you sign into a website, a friendly banner slides down offering to save your credentials, sync them across devices, and autofill them automatically next time you visit.

On the surface, it feels like an obvious win for everyday security. Password managers encourage unique, complex passwords instead of reused ones. Yet bundling a credential vault directly inside a web browser creates a fundamental architectural contradiction: it places the keys to your entire digital life inside the single most complex, internet-facing application on your machine.

A modern web browser executes millions of lines of untrusted JavaScript from strangers every single day. Turning that same application into the custodian of your banking, email, and server logins is convenience masquerading as security.

---

## 2. Three Real-World Hazards of In-Browser Vaults

Omitting a built-in password manager from Mise Browser was not an oversight or a missing feature on a backlog. It was a deliberate security boundary designed to eliminate three well-documented classes of attack:

1. **The Number-One Target for Infostealers:**
   Across the modern malware landscape, browser profile directories (specifically Chromium's `Login Data` database and session stores) are the primary target of commodity infostealers. These scripts do not need sophisticated kernel exploits; they simply read known profile paths under the active user account and exfiltrate every saved credential in seconds. When a browser refuses to store passwords on disk, there is no vault sitting in its profile directory to steal.

2. **Invisible Form Scraping and Silent Autofill:**
   In-browser autofill engines constantly inspect webpage DOM trees to decide where to inject usernames and passwords. Malicious scripts and compromised third-party trackers have repeatedly abused this behaviour by inserting invisible, zero-opacity, or off-screen `<input type="password">` fields onto otherwise legitimate pages. The moment autofill triggers, the hidden form silently harvests credentials without the user ever realising a login prompt existed.

3. **Eroding the Guest-to-Host Isolation Boundary:**
   For a built-in password manager to autofill a webpage, the browser must inject privileged helper logic into untrusted guest webviews and open IPC channels that carry raw secrets across the security boundary. Every bridge between host chrome and untrusted guest content increases the attack surface. Keeping credentials strictly outside the browser preserves Mise's zero-trust separation between host and guest processes.

---

## 3. Why Dedicated Password Managers Win

Dedicated password managers exist for one job and one job only: protecting secrets at rest and releasing them strictly on explicit user intent. Unlike a web browser, tools such as **KeePassXC**, **Bitwarden**, **1Password**, and the standard Unix **`pass`** utility do not render untrusted websites, run third-party ad networks, or parse arbitrary media codecs.

Separating your credential vault from your browser yields immediate, practical benefits:

* **Independent Threat Boundaries:** A vulnerability or malicious script inside a webpage cannot reach across process boundaries to enumerate a standalone encrypted vault.
* **True Portability and Zero Vendor Lock-In:** Your passwords belong to you, not to a browser vendor's cloud sync ecosystem. You can switch browsers, run multiple isolated workspaces, or move across Linux, macOS, and mobile devices without ever exporting a fragile CSV file.
* **Explicit User Intent:** Whether you summon a credential via `wofi-pass` / `rofi-pass` with an automatic clipboard wipe timer, or use KeePassXC Auto-Type at the OS compositor level, a secret is only ever typed or pasted when *you* deliberately trigger it.

---

## 4. The Mise Browser Approach: Clean Boundaries, Zero Clutter

Rather than shipping a half-baked internal vault or nagging you with "Save password?" popups on every login screen, Mise Browser stays out of the credential storage business entirely.

When you pair Mise's isolated container workspaces (`persist:workspace_<id>`) with a dedicated external vault, each tool does what it does best:

* **Mise Browser** focuses on lean rendering, keyboard-first ergonomics, container isolation, and local threat inspection via Mise Sentinel.
* **Your Password Manager** holds your encrypted vault offline or under your chosen sync model, releasing credentials only on explicit keypress and clearing your clipboard automatically seconds later.

If you are setting up Mise on Linux and want step-by-step instructions for `pass`, `wl-copy` auto-wipe timers, KeePassXC Auto-Type on Wayland, or standalone desktop vaults, see our [External Password Managers Guide](/guide/password-managers).

Good security is rarely about cramming every possible tool into a single monolithic binary. More often, it comes from knowing exactly which responsibilities a browser should refuse to take on.

# Signed Threat Feeds & Community Intelligence

Mise Sentinel keeps threat definitions up to date using Ed25519-signed manifests and a privacy-preserving community submission workflow.

***

## 1. Feed Audit Tab

* Open the Security Console and select **Feed Audit** to inspect every installed signed community rule, its author, creation date, category, false-positive notes, test vectors, and Ed25519 signature.
* Feeds missing mandatory provenance fields or failing Ed25519 verification or monotonic anti-rollback version checks are rejected automatically.
* Feed updates are **unconditionally disabled in Private Mode** (`MisePrivateProfile`).

***

## 2. Submitting PII-Scrubbed Rule Candidates

* In the **Submit Rule Candidate** flow, Sentinel locally redacts home directory paths (`/home/...`, `/Users/...`, `C:\Users\...`), usernames, email addresses, SSH private/public keys, Bearer tokens, and API keys before generating a JSON candidate bundle.
* Preview the scrubbed JSON locally before copying it or opening a pre-filled GitHub Issue. Disabled in Private Mode.

***

## 3. Automated Signed Feed & Triage Pipeline

* Scheduled GitHub Actions workflows assemble upstream OpenSSF Malicious Packages (`OSV.dev` `MAL-*`) and Abuse.ch MalwareBazaar SHA-256 indicators alongside curated YARA rules.
* Every rule must pass provenance validation, `YaraEngine` compilation, `testVectors` verification, and a checked-in benign-corpus anti-false-positive gate before being signed with Ed25519 and published to the rolling `sentinel-feeds` release (`sentinel-feed.json` and `sentinel-feed.sig`).
* Community `sentinel-rule-candidate` GitHub Issues are automatically triaged for PII hygiene, schema validity, and benign-corpus safety.

***

## 4. Exportable PII-Scrubbed Audit Receipts

From the Security Console **Report** tab, click **Copy Receipt (MD)** or **Export Receipt (JSON)** (`mise-sentinel-audit-receipt-v1`) to generate a shareable incident summary for bug trackers or compliance tickets:

* Reuses `scrubPiiText` and `scrubSensitiveUrl` to redact home paths, usernames, email addresses, SSH keys, Bearer tokens, and API tokens automatically.
* Excludes raw `decodedLayers` payload bodies, masks the workspace name in Private Mode (`Private`, omitting `remoteUrl`), and performs zero automatic disk writes.

***

## Related Sentinel Pages

* [Overview & Setup](/guide/mise-sentinel)
* [Scanning, Sandbox & Dissectors](/guide/sentinel-scanning-and-dissectors)
* [DevShield & Supply-Chain](/guide/sentinel-devshield)
* [Social Guard & Form-Skimmer](/guide/sentinel-social-guard)

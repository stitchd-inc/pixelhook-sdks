# Changelog

## 0.3.0

- Capture > Create: new format **Accessibility** (1 extra credit), the WCAG 2.2 A and AA problems of the page. An API key made before this format existed does not allow it: create a new key.
- The credential's description no longer mentions agent keys. Pixelhook has one kind of API key now, and existing agent keys keep working.

## 0.2.2

- New Pixelhook logo on the nodes and the credentials.

## 0.2.1

- Capture > Create: the Stealth option's description and the README say stealth needs the URL
  source. The API refuses `auto` or `always` on an HTML capture with `VALIDATION_ERROR`.

## 0.2.0

- Capture > Create: new options **Stealth** (`off`, `auto`, `always`; paid plans, 1 extra credit when used), **Proxy Mode** (`always` loads the page through Pixelhook's managed residential proxy; Pro plan and up) and **Proxy Country** (the proxy's exit country).
- Markdown > Extract: the output has `diagnosticsSummary`, the one-line summary of what stealth and the managed proxy did (null when there is nothing to report). Capture > Create and Get return the full `diagnostics` object from the API.
- Capture > Get Many: the Status filter offers only Completed, Failed and Blocked. The API lists only finished captures and refuses `queued` and `running` with `VALIDATION_ERROR`.

## 0.1.0

First release.

- Pixelhook node: Capture (Create, Get, Get Many, Delete, Download Artifact), Markdown (Extract), Flow (Get Many, Run, Get Run, Pause, Resume, Get Alerts), Comparison (Create, Get), Audit (Create, Get) and Instruction (Translate). Usable as an AI agent tool.
- Pixelhook Trigger node: receives signed Pixelhook job webhooks.
- Pixelhook API credentials with a connection test.

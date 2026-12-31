# Changelog

## 0.5.1 (2026-12-31)

- Capture > Create and Markdown > Extract: when **Additional Options (JSON)** has a field that Pixelhook does not know, for example a misspelled one, the output has `warnings`, which name it. Before, the node dropped them when it waited for the result.

## 0.5.0 (2026-12-31)

- **Breaking:** the **Audit** and **Comparison** resources are gone, because Pixelhook's API no longer has them. To audit a page, use Capture > Create with the new **Audit** format (1 extra credit): the report is in `extractedJson.audit`. To compare devices, make one capture per device.
- **Breaking:** the trigger no longer offers the `audit.*` and `comparison.*` events. Pixelhook does not send them anymore.

## 0.4.0 (2026-12-29)

- Capture > Create: a **Preset** now keeps its own formats, device and full-page setting unless you change these fields in the node. Before, the node's defaults (PNG, Desktop, off) always replaced them. To force a default over a preset, put it in **Additional Options (JSON)**. Without a preset, nothing changes.
- Capture > Create downloads the file that the preset's formats produced.
- A network error or an HTTP 5xx response no longer loses a running job. The node repeats reads and job submissions (with the same idempotency key) up to two times, and keeps waiting for a job when a status check fails.
- **Retry On Fail** gets the same job back when the node did not see the job's end, so you do not pay for a second one.
- Errors while waiting have the job's ID in the output (with **On Error** > **Continue**).
- Credentials: the Base URL must use `https://`. `http://` works only for `localhost`, `127.0.0.1` and `[::1]`, so the API key is never sent in clear text. If your self-hosted Pixelhook uses `http://` on another host, add TLS before you update.

## 0.3.0 (2026-12-27, not published)

- Capture > Create: new format **Accessibility** (1 extra credit), the WCAG 2.2 A and AA problems of the page. An API key made before this format existed does not allow it: create a new key.
- The credential's description no longer mentions agent keys. Pixelhook has one kind of API key now, and existing agent keys keep working.

## 0.2.2 (2026-12-21)

- New Pixelhook logo on the nodes and the credentials.

## 0.2.1 (2026-12-21)

- Capture > Create: the Stealth option's description and the README say stealth needs the URL
  source. The API refuses `auto` or `always` on an HTML capture with `VALIDATION_ERROR`.

## 0.2.0 (2026-12-21)

- Capture > Create: new options **Stealth** (`off`, `auto`, `always`; paid plans, 1 extra credit when used), **Proxy Mode** (`always` loads the page through Pixelhook's managed residential proxy; Pro plan and up) and **Proxy Country** (the proxy's exit country).
- Markdown > Extract: the output has `diagnosticsSummary`, the one-line summary of what stealth and the managed proxy did (null when there is nothing to report). Capture > Create and Get return the full `diagnostics` object from the API.
- Capture > Get Many: the Status filter offers only Completed, Failed and Blocked. The API lists only finished captures and refuses `queued` and `running` with `VALIDATION_ERROR`.

## 0.1.0 (2026-12-20, not published)

First release.

- Pixelhook node: Capture (Create, Get, Get Many, Delete, Download Artifact), Markdown (Extract), Flow (Get Many, Run, Get Run, Pause, Resume, Get Alerts), Comparison (Create, Get), Audit (Create, Get) and Instruction (Translate). Usable as an AI agent tool.
- Pixelhook Trigger node: receives signed Pixelhook job webhooks.
- Pixelhook API credentials with a connection test.

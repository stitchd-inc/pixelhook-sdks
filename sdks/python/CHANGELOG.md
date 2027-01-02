# Changelog

## 4.1.1 (2027-01-02)

Fixed:

- README: PII redaction works on every paid plan, from Starter up. It said that it needs the Pro plan. The
  code is the same as in 4.1.0.

## 4.1.0 (2026-12-31)

New:

- `capture()` returns the request fields that the API ignored, for example a misspelled option, in
  `warnings` of the record. When the capture failed, they are in the record of the error (`body`).
  Before, only `submit_capture()` returned them.

## 4.0.0 (2026-12-31)

Breaking:

- Removed audits and comparisons as separate jobs, because the API no longer has `/api/v1/audits` and
  `/api/v1/comparisons`: `audit()`, `submit_audit()`, `get_audit()`, `list_audits()`,
  `delete_audit()`, `compare()`, `submit_comparison()`, `get_comparison()`, `list_comparisons()` and
  `delete_comparison()`.
- Webhooks: the `audit.*` and `comparison.*` events are gone.

What to use instead:

- Audit: add `audit` to `formats` of a capture or flow (+1 credit). The report is in
  `extractedJson.audit`, and it expires with the capture.
- Comparison: make one capture per device, or a flow with several `deviceProfiles`.

## 3.6.0 (2026-12-30)

New:

- Visual Reviews: `list_visual_review_builds()` and `get_visual_review_build()` read the builds of a project and
  their screenshots, `download_visual_review_image()` gets an image or its difference, and
  `cancel_visual_review_build()` stops a build. Only a signed-in person can approve changes.

## 3.5.0 (2026-12-29)

New:

- `redaction` takes `fail_on_error`: with `True`, a capture fails with `REDACTION_FAILED`, free of
  charge, when `custom_regex` cannot be applied. The default (`False`) completes it with a warning.

Fixed:

- `delete_capture()`, `delete_flow()`, `delete_audit()`, `delete_comparison()` and `delete_preset()` no
  longer raise a 404 when the first attempt deleted the item but its response was lost.

## 3.4.1 (2026-12-29)

- `list_captures()` and `iter_captures()` raise `ValueError` for an empty `status` list, before any
  request. An empty list was sent as no filter, so a loop that deletes what it gets could delete every
  capture.
- `create_flow()` documents `captureOptions` > `goal`: what the whole flow is for. Self-healing reads it.

## 3.4.0 (2026-12-28)

New:

- `cancel_capture()` and `cancel_flow_run()` stop a queued or running job.
- `list_captures()` and `iter_captures()` take `status` (`"completed"`, `"failed"`, `"blocked"`, or a
  list).

Fixed:

- `iter_captures()` no longer fails with `INVALID_CURSOR` when the loop deletes the captures it gets. It
  now requests the next page before it hands out the last capture of a page.
- `verify_webhook_signature()` and `verify_webhook()` return `False` for a timestamp with non-ASCII
  digits and for a `str` payload that is not valid Unicode. They raised `UnicodeEncodeError`.
- `wait_timeout` includes the retries of a poll. A long `Retry-After` could exceed it, and could raise
  the 429 instead of `JOB_TIMEOUT`.
- Whitespace around `api_key` is removed. A key with a line break, space or other invalid character
  raises `ValueError` when it is set, with a message that does not contain the key.
- `create_signed_render_url()` raises `ValueError` for a URL longer than 2000 characters, and for a `|`
  in the URL, project id or device profile. The API always refused these render URLs.
- An empty, `.` or `..` id raises `ValueError`.
- The documentation of `timeout` says what it limits: each wait on the connection, not a whole attempt.

## 3.3.0 (2026-12-27)

- New capture format `accessibility` (+1 credit): checks the rendered page against WCAG 2.2 A and AA.
  The result is `extractedJson["accessibility"]` (`outputs["accessibility"]` in webhooks). Flows accept
  it too. An API key made before this format existed does not allow it: create a new key.
- The `audit()` and `get_audit()` docstrings describe zero-retention audits. Their
  report goes to `webhook_url` and is not stored, so `audit()` returns `zeroRetention: True` without
  `scores` and `findings`.

## 3.2.1 (2026-12-21)

Documentation only.

- The `stealth` docstring says stealth needs `url`: the API refuses `stealth: "auto"` or
  `"always"` on a raw `html` capture with `400 VALIDATION_ERROR` on every plan.

## 3.2.0 (2026-12-21)

Support and documentation for the API's stealth mode, managed proxy, capture diagnostics and
time-of-day flow schedules.

- New capture parameter `stealth` (`"off"`, `"auto"` or `"always"`) for sites behind bot
  protection, on captures, batches, presets and flow `captureOptions`. Paid plans only
  (`PixelhookError` with code `PLAN_UPGRADE_REQUIRED` on Free); +1 credit when stealth was used.
- New capture parameters `proxy_mode` (`"direct"` or `"always"`) and `proxy_country` (new
  `MANAGED_PROXY_COUNTRIES` tuple) load the page through Pixelhook's managed residential proxy
  (Pro plan and up), on captures and batches. `CAPTURE_ERROR_CODES` adds `PROXY_UNAVAILABLE` and
  `PROXY_BUDGET_EXCEEDED`.
- Documented the capture record's `diagnostics`: `summary` (one line), `stealth` (`mode`, `used`,
  `challengeSeen`, `challengeCleared`, `attempts`), `network` (managed proxy country and
  `proxyBytes`), `warnings` and `challengeDetected`. Prefer it to `diagnosticsJson`.
- `create_flow()` / `update_flow()` document `captureOptions` `locale`, `timezone`,
  `geolocation`, `stealth`, `proxyMode` and `proxyCountry`, and `scheduleTimeOfDay` with
  `scheduleTimezone` for `daily` and `weekly` flows at a local time.
- `get_batch()` documents the batch `status`, which is `"failed"` when every page failed.
- `capabilities()` documents `stealth` and `managedProxy`.

## 3.1.1 (2026-12-20)

No code changes. The project URL now points to the new repository, `stitchd-inc/pixelhook-sdks`, so PyPI trusted publishing works for it.

## 3.1.0 (2026-12-19)

New methods for pausing Capture Flows, plus documentation for API changes since 3.0.0.

- `pause_flow(flow_id)` and `resume_flow(flow_id)` pause and resume a Capture Flow without
  deleting it (`update_flow(flow_id, {"enabled": False})` does the same). Flows report `pausedBy`
  (`"user"` or `"failures"`), `pausedAt`, `pausedReason` and `consecutiveFailures`; running a
  paused flow raises `PixelhookError` with code `FLOW_PAUSED` (409).
- `create_flow()` / `update_flow()` document `captureOptions` (waits, failure conditions, request
  blocking, page cleanup, full-page controls, watermark, `videoDurationMs`, `scrollVideo`) and
  `enabled`. Interactive flows refuse `videoDurationMs` and `scrollVideo` with
  `400 VALIDATION_ERROR`: their video records the whole run and is billed by the length it
  recorded.
- `get_run_diff()` documents that a diff is recorded for flows with a `visual_change`,
  `content_change` or `selector_text` rule.
- `verify_webhook()` documents that it also verifies Capture Flow alerts sent to a Custom Webhook
  alert route; the README describes their body (`eventType`, `title`, `summary`, `targetUrl`,
  `runUrl`, `metrics`, `timestamp`).
- README: `outputs.video.durationMs` in capture webhooks, and alert delivery (Slack and Linear
  alerts link the run and attach before, after and difference screenshots to change alerts).

## 3.0.0 (2026-12-19)

A fresh start for the Python SDK. Earlier 1.x and 2.x releases were pre-launch and are superseded
by this release; it carries no deprecated options or compatibility shims.

Options after `url` / `urls` in the capture, batch, audit and comparison methods are keyword-only.

The SDK covers:

- Asynchronous jobs with waiting helpers: `capture()`, `audit()`, `compare()` and `run_flow()`
  submit a job and poll until it finishes (`wait_timeout`, `poll_interval`; code `JOB_TIMEOUT`
  when the limit is reached). `submit_capture()`, `submit_audit()`, `submit_comparison()` and
  `start_flow_run()` return at once; `get_capture()`, `get_audit()`, `get_comparison()` and
  `get_flow_run()` read the status. Results can also be delivered to `webhook_url`.
- Captures: every format in `CAPTURE_FORMATS` (images, PDF, MP4 video, HTML, MHTML, Markdown,
  text, metadata, elements, JSON extraction, audit), failure conditions, request blocking, wait
  controls, page state, HTTP auth and proxies, full-page controls, watermarks, PII redaction,
  `config=` (for example `translate_instruction(...)["config"]`) and bring-your-own storage
  (`byos_upload_url`, or the project's storage destination). Artifacts download with
  `download_artifact()`.
- Batches: `capture_batch()` with every capture option, per-page webhooks and
  `byos_upload_urls`; `get_batch()`.
- Capture presets: `list_presets()`, `create_preset()`, `get_preset()`, `update_preset()`,
  `delete_preset()` and `preset=` on captures and batches.
- Stored results: `list_captures()` / `iter_captures()` (cursor pagination), `list_audits()`,
  `list_comparisons()`, `list_runs()` and the matching delete methods.
- Capture Flows: `create_flow()`, `update_flow()`, `list_flows()`, `delete_flow()`, run history,
  visual diffs (`get_run_diff()`) and alerts (`get_flow_alerts()`). Flow `alertRules` decide when
  to alert; alerts go to `alertEmails`, to the alert routes (Slack, Linear, webhook) listed in
  `alertRouteIds`, or to both. Routes are opt-in: the default `[]` sends to none.
  `list_alert_routes(project_id)` lists the project's routes and their ids.
- Signed render URLs: `create_signed_render_url()` signs locally with a project render signing
  key (no network request); `sign_render_url()` asks the API to sign one.
- Webhook verification: `verify_webhook(payload, headers, secret)` and
  `verify_webhook_signature(payload, signature, timestamp, secret, tolerance_seconds=300)` check
  the timestamped `X-Pixelhook-Signature-V2` signature in constant time and reject stale
  deliveries. `get_webhook_signing_secret()` and `rotate_webhook_signing_secret()` manage the
  project secret.
- Reliability: automatic retries with backoff and `Retry-After` (`max_retries`, default 2), an
  `Idempotency-Key` on every job submission so retries never create a second job,
  `PixelhookError` / `PixelhookConnectionError` with status, code and parsed error body, and API
  credentials that are never forwarded on cross-origin redirects.
- Zero runtime dependencies (standard library only), Python 3.9+, inline type hints (`py.typed`).

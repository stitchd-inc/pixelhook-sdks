# Changelog

## 4.1.0 (2026-12-31)

New:

- `capture()` returns the request fields that the API ignored, for example a misspelled option, in
  `warnings` of the record. When the capture failed, they are in the record of the error (`body`).
  Before, only `submitCapture()` returned them.

## 4.0.0 (2026-12-31)

Breaking:

- Removed audits and comparisons as separate jobs, because the API no longer has `/api/v1/audits` and
  `/api/v1/comparisons`: `audit()`, `submitAudit()`, `getAudit()`, `listAudits()`, `deleteAudit()`,
  `compare()`, `submitComparison()`, `getComparison()`, `listComparisons()` and `deleteComparison()`.
  Their types are gone too, and `CreateFlowOptions.mode` no longer takes `audit` or `comparison`.
- Webhooks: the `audit.*` and `comparison.*` events are gone, and so is the `JobWebhookPayload` type.

What to use instead:

- Audit: add `audit` to `formats` of a capture or flow (+1 credit). The report is in
  `extractedJson.audit`, and it expires with the capture.
- Comparison: make one capture per device, or a flow with several `deviceProfiles`.

## 3.6.0 (2026-12-30)

New:

- Visual Reviews: `listVisualReviewBuilds()` and `getVisualReviewBuild()` read the builds of a project and
  their screenshots, `downloadVisualReviewImage()` gets an image or its difference, and
  `cancelVisualReviewBuild()` stops a build. Only a signed-in person can approve changes.

## 3.5.0 (2026-12-29)

New:

- `redaction.failOnError`: with `true`, a capture fails with `REDACTION_FAILED`, free of charge, when
  `customRegex` cannot be applied. The default (`false`) completes it with a warning.

Fixed:

- `deleteCapture()`, `deleteFlow()`, `deleteAudit()`, `deleteComparison()` and `deletePreset()` no longer
  reject with a 404 when the first attempt deleted the item but its response was lost.

## 3.4.1 (2026-12-29)

New:

- `FlowCaptureOptions` has `goal`: what the whole flow is for. Self-healing reads it.

Fixed:

- `listCaptures()` and `iterateCaptures()` reject an empty `status` list with a `TypeError`, before any
  request. An empty list was sent as no filter, so a loop that deletes what it gets could delete every
  capture.

## 3.4.0 (2026-12-28)

New:

- `cancelCapture()` and `cancelFlowRun()` stop a queued or running job.
- `listCaptures()` and `iterateCaptures()` take `status` (`completed`, `failed`, `blocked`, or a list).
- `FlowStep` has `intent`, `href`, `tab` and `frame`, and the step type `hover`.

Fixed:

- `iterateCaptures()` no longer fails with `INVALID_CURSOR` when the loop deletes the captures it gets.
  It now requests the next page before it hands out the last capture of a page.
- The wait limit (`timeoutMs` of `capture()`, `audit()`, `compare()`, `runFlow()` and
  `waitForCapture()`) includes the retries of a poll. A long `Retry-After` could exceed it, and could
  reject with the 429 instead of `JOB_TIMEOUT`.
- Whitespace around `apiKey` is removed. A key with a line break, space or other invalid character is
  refused by the constructor, with a message that does not contain the key.
- `console.log(client)` and `JSON.stringify(client)` no longer show the API key and the render signing
  secret. `client.apiKey` still reads the key at run time.
- `createSignedRenderUrl()` throws for a URL longer than 2000 characters, and for a `|` in the URL,
  project id or device profile. The API always refused these render URLs.
- An empty, `.` or `..` id is refused. `fetch` resolved it, and the request went to another endpoint.
- A request body is not sent on to another origin after a redirect. The call rejects with the redirect's
  status.

## 3.3.0 (2026-12-27)

- New capture format `accessibility` (+1 credit): checks the rendered page against WCAG 2.2 A and AA.
  The result is `extractedJson.accessibility` (`outputs.accessibility` in webhooks), with the new types
  `AccessibilityResult`, `AccessibilityProblem` and `AccessibilityImpact`. Flows accept it too. An API
  key made before this format existed does not allow it: create a new key.
- `AuditReport` has `zeroRetention`. The report of a zero-retention audit goes to `webhookUrl` and is
  not stored, so `audit()` returns it without `scores` and `findings`.

## 3.2.1 (2026-12-21)

Documentation only.

- The `stealth` option doc comment says stealth needs `url`: the API refuses `stealth: "auto"` or
  `"always"` on a raw `html` capture with `400 VALIDATION_ERROR` on every plan.

## 3.2.0 (2026-12-21)

Types and documentation for the API's stealth mode, managed proxy, capture diagnostics and
time-of-day flow schedules.

- New capture option `stealth` (`"off"`, `"auto"` or `"always"`; new `StealthMode` type) for
  sites behind bot protection, on captures, batches, presets and flows. Paid plans only
  (`403 PLAN_UPGRADE_REQUIRED` on Free); +1 credit when stealth was used.
- New capture options `proxyMode` (`"direct"` or `"always"`; new `ProxyMode` type) and
  `proxyCountry` (new `MANAGED_PROXY_COUNTRIES` list and `ManagedProxyCountry` type) load the page
  through Pixelhook's managed residential proxy (Pro plan and up). New error codes
  `PROXY_UNAVAILABLE` and `PROXY_BUDGET_EXCEEDED` in `CaptureErrorCode`.
- `CaptureDiagnostics` adds `summary` (one line), `stealth` (new `StealthDiagnostics` type:
  `mode`, `used`, `challengeSeen`, `challengeCleared`, `attempts`) and `network` (new
  `CaptureNetwork` type: `route`, `country`, `proxyBytes`, `capped`).
- `CaptureRecord` (from `getCapture()`) adds `diagnostics`, `network`, `finalUrl`, `failedStep`
  and `webhookDelivery`. Read `diagnostics` rather than `diagnosticsJson`, whose fields can change.
  `CaptureResult` adds `finalUrl`.
- Flows: `FlowCaptureOptions` accepts `locale`, `timezone`, `geolocation`, `stealth`, `proxyMode`
  and `proxyCountry`. `CreateFlowOptions` / `UpdateFlowOptions` add `scheduleTimeOfDay` and
  `scheduleTimezone` to run `daily` and `weekly` flows at a local time.
- `BatchCaptureResponse.status` can be `"failed"` (every page failed).
- `JobStatus` adds `queuePosition` and `webhookDelivery` (new `WebhookDelivery` type).
- `capabilities()` returns the new `Capabilities` type, with `stealth` and `managedProxy`
  (`available`, `countries`) typed.

## 3.1.1 (2026-12-20)

No code changes. The package metadata now points to the new repository, `stitchd-inc/pixelhook-sdks`, so npm trusted publishing works for it.

## 3.1.0 (2026-12-19)

New methods for pausing Capture Flows, plus types and documentation for API changes since 3.0.0.

- `pauseFlow(flowId)` and `resumeFlow(flowId)` pause and resume a Capture Flow without deleting
  it. `updateFlow()` takes the new `UpdateFlowOptions`, which adds `enabled` (`false` pauses,
  `true` resumes). Flows report `pausedBy` (`"user"` or `"failures"`), `pausedAt`, `pausedReason`
  and `consecutiveFailures`; running a paused flow fails with `409 FLOW_PAUSED`.
- `createFlow()` / `updateFlow()` accept `captureOptions` (new `FlowCaptureOptions` type): waits,
  failure conditions, request blocking, page cleanup, full-page controls, watermark,
  `videoDurationMs` and `scrollVideo`. Interactive flows refuse `videoDurationMs` and `scrollVideo`
  with `400 VALIDATION_ERROR`: their video records the whole run and is billed by the length it
  recorded.
- `CreateFlowOptions` adds `deviceProfile`, `compareProfiles` and `scheduleIntervalMinutes`, and
  the advanced options accept `null` to clear them.
- `CaptureOutputs.video` has `durationMs` (the recording's length), and `CaptureOutputs.mhtml` is
  typed.
- New `AlertRouteWebhookPayload` type for Capture Flow alerts sent to a Custom Webhook alert route
  (`eventType`, `title`, `summary`, `targetUrl`, `runUrl`, `metrics`, `timestamp`).
  `verifyWebhook()` verifies them with the route's secret.
- `getRunDiff()` documents that a diff is recorded for flows with a `visual_change`,
  `content_change` or `selector_text` rule.
- README: alert delivery (Slack and Linear alerts link the run and attach before, after and
  difference screenshots to change alerts), interactive flow video, and pausing a flow.

## 3.0.0 (2026-12-19)

A fresh start for `@pixelhook/sdk`. The 1.x and 2.x releases were pre-launch builds and are
superseded by this version; it carries no compatibility code for them.

The SDK covers the whole public API:

- Asynchronous captures, audits, comparisons and flow runs. `capture()`, `audit()`, `compare()`
  and `runFlow()` submit the job and wait for the result; `submitCapture()`, `submitAudit()`,
  `submitComparison()` and `startFlowRun()` return the 202 body at once. `audit()`, `compare()`
  and their `submit*` forms take one options object.
- Batch captures, capture presets (`preset` by id or name), natural-language capture translation
  and stored results (list, read, download, delete).
- Signed render URLs: `signRenderUrl()` (server-signed) and `createSignedRenderUrl()` (signed
  locally with a project render signing key).
- Capture Flows: create, update, run, runs and alerts, with `alertRules`, `alertEmails` and
  opt-in `alertRouteIds`; `listAlertRoutes()` lists the project's alert routes.
- Webhook verification of the timestamped `X-Pixelhook-Signature-V2` signature:
  `verifyWebhook(payload, headers, secret, options?)` and
  `verifyWebhookSignature(payload, signature, timestamp, secret, options?)`.
- Retries with backoff for rate limits, queue limits and transient errors, idempotency keys, and
  typed errors (`PixelhookError` with the API's `code`).

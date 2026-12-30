# @pixelhook/sdk

Official zero-dependency JavaScript & TypeScript SDK for the [Pixelhook](https://pixelhook.dev) Website Capture & Intelligence API.

## Installation

```bash
npm install @pixelhook/sdk
```

Requires Node.js 18+ (uses native `fetch`).

## Quickstart

```ts
import { PixelhookClient } from "@pixelhook/sdk";

const client = new PixelhookClient({
  apiKey: process.env.PIXELHOOK_API_KEY!,
  // timeoutMs: 60_000, // default; requests are aborted after this many milliseconds (0 = no timeout)
  // maxRetries: 2, // default; see "Errors, Timeouts and Retries" (0 = no retries)
});

// Capture AVIF screenshot + Markdown in a single navigation. Captures are asynchronous:
// capture() submits the job and polls until it finishes (default limit: 10 minutes).
const capture = await client.capture({
  url: "https://example.com",
  formats: ["avif", "markdown"],
  resizeWidth: 1280,
  fullPage: true,
});

console.log(capture.pageTitle, capture.extractedJson?.markdown);
const image = await client.downloadArtifact(capture.id); // Uint8Array (AVIF)
```

`capture()` resolves with the stored `CaptureRecord`. Text outputs are in `extractedJson`;
download images, PDFs, videos, HTML and MHTML archives with `downloadArtifact(id, kind?)`
(`kind`: `"pdf"`, `"video"`, `"html"` or `"mhtml"`; the image when omitted).

To control polling yourself, submit the job and read it later:

```ts
const job = await client.submitCapture({ url: "https://example.com", formats: ["png"] });
// job -> { id, status: "queued", statusUrl, estimatedCredits }
const { capture: current } = await client.getCapture(job.id); // status: queued | running | completed | failed
```

Pass `webhookUrl` (and `webhookSecret`) to have the full result, with base64 `outputs`, POSTed to
you when the job finishes. Zero-retention captures are never stored, so they need `webhookUrl` or
`byosUploadUrl`: use `submitCapture()` for them, because there is nothing to poll for.

Audits, comparisons and flow runs work the same way: `audit()`, `compare()` and `runFlow()` wait
for the result; `submitAudit()`, `submitComparison()` and `startFlowRun()` return at once, and
`getAudit()`, `getComparison()` and `getFlowRun()` read the status.

`audit()` and `compare()` take one options object and optional wait options:

```ts
// audit({ url, projectId?, webhookUrl?, webhookSecret? }, wait?)
const report = await client.audit({ url: "https://example.com" }, { timeoutMs: 120_000 });

// compare({ url, profiles?, projectId?, webhookUrl?, webhookSecret? }, wait?)
// profiles: 2-4 device profile ids, default ["desktop", "iphone_15_pro"]
const cmp = await client.compare({ url: "https://example.com", profiles: ["desktop", "pixel_8"] });
```

`submitAudit()` and `submitComparison()` take the same options object, with `SubmitOptions`
(`idempotencyKey`) in place of the wait options.

When the organization, project or API key requires zero retention, an audit needs `webhookUrl`
(otherwise `400 ZERO_RETENTION_DELIVERY_REQUIRED`). The report goes there and is not stored:
`audit()` then returns `zeroRetention: true` without `scores` and `findings`.

To embed a screenshot in a page (`<img src>`), use a signed render URL: `createSignedRenderUrl()`
signs it locally with a project render signing key (no network request), `signRenderUrl()` asks
the API to sign it. It is the one synchronous, cached path. The API refuses a target URL longer than
2000 characters or with a `|` in it, so `createSignedRenderUrl()` throws for these: write `|` as `%7C`.

## Errors, Timeouts and Retries

Every API error rejects with a `PixelhookError` carrying `status`, `code` and, when the API sent
JSON, the parsed `body`. When `capture()` finds that the capture ran but failed, it rejects with
status 422, the capture's `errorCode` as `code`, and the capture record in `err.body`. A request that
exceeds `timeoutMs` rejects with `code: "TIMEOUT"`; a job still running after the wait limit rejects
with `code: "JOB_TIMEOUT"` (the job keeps running: read it later with `getCapture()`, or stop it with
`cancelCapture()`). The wait limit counts from the submission and includes the retries of each poll.

When Pixelhook cannot be reached, or the connection breaks, the SDK rejects with a
`PixelhookConnectionError` (a subclass of `PixelhookError`, `code: "CONNECTION_ERROR"`, `status: 0`).
It carries `phase` (`"request"`: no response arrived; `"response"`: the response broke off),
`attempts` (retries included) and the underlying error as `cause`.

```ts
import { PixelhookConnectionError, PixelhookError } from "@pixelhook/sdk";

try {
  await client.capture({ url: "https://example.com", waitForSelector: "#app" });
} catch (err) {
  if (err instanceof PixelhookConnectionError) console.error(err.phase, err.attempts, err.cause);
  else if (err instanceof PixelhookError) console.error(err.status, err.code, err.message);
}
```

### Retries

Failed requests are retried up to `maxRetries` times (default `2`; `0` disables retries). A capture
is never submitted (and charged) twice:

| Request                                                                                                                                        | Retried on                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`, `DELETE`                                                                                                                                | network errors, timeouts, HTTP 408, 429, 500, 502, 503, 504                                                                                |
| Job submissions (`submitCapture`, `capture`, `captureBatch`, `submitAudit`, `audit`, `submitComparison`, `compare`, `startFlowRun`, `runFlow`) | the same as `GET`, plus HTTP 409 `IDEMPOTENCY_KEY_IN_USE` (they send an `Idempotency-Key`)                                                 |
| Other `POST`, `PATCH`, `PUT`                                                                                                                   | HTTP 429, HTTP 503 with `Retry-After`, and connection failures before the request was sent (`ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`) only |

Job submissions send an `Idempotency-Key` header: a new UUID for every call, reused on that call's
retries. The API stores the first response for 24 hours and returns it (with
`Idempotent-Replayed: true`) to a retry, so a retry after a timeout or a connection reset never
creates a second job. Pass your own key to make a submission safe to repeat across processes or
restarts, for example a job id from your database:

```ts
await client.submitCapture({ url: "https://example.com" }, { idempotencyKey: "invoice-1042" });
await client.capture({ url: "https://example.com" }, { idempotencyKey: "invoice-1042-png" });
```

The same key with a different request body is rejected with 422 `IDEMPOTENCY_KEY_REUSED`. Other
`POST` requests are never retried after a connection reset or a timeout, because the server may
already have processed them. The delay before retry `n` (from 0) is `min(500 ms * 2^n, 8 s)` plus
up to 250 ms of random jitter. A `Retry-After` header (seconds or an HTTP date) replaces it, capped
at 60 seconds. The polling helpers (`capture()`, `waitForCapture()`, `audit()`, `compare()`,
`runFlow()`) use the same retrying `GET`, so a short outage does not abort a wait.

```ts
const patient = new PixelhookClient({ apiKey: process.env.PIXELHOOK_API_KEY!, maxRetries: 5 });
```

### Rate limits and queue limits

Each organization runs its plan's number of jobs (captures, audits, comparisons, flow-run pages) at
once, and more can wait in its queue. A submission beyond that returns HTTP 429 `QUEUE_FULL` with
`Retry-After: 5`. Nothing is queued or charged, so it is safe to retry:

| Plan       | Running at once | Queued | 429 `QUEUE_FULL` at | Batch URLs |
| ---------- | --------------- | ------ | ------------------- | ---------- |
| Free       | 1               | 5      | 6 unfinished jobs   | 5          |
| Starter    | 2               | 20     | 22                  | 15         |
| Pro        | 5               | 50     | 55                  | 30         |
| Business   | 20              | 100    | 120                 | 50         |
| Enterprise | 50              | 200    | 250                 | 50         |

Request limits per IP: 1,200 requests per minute in total, and 600 per minute to `GET /api/v1/render`
(fresh, uncached renders: 30 per hour per signed URL and 120 per hour per IP). An organization can
have 200 failed or blocked captures per hour (429 `FAILED_CAPTURE_LIMIT`). Exceeded request limits
return 429 `RATE_LIMITED` with `Retry-After`. The client retries 429 responses up to `maxRetries` times, waiting
for `Retry-After`. If the retries are used up, it throws a `PixelhookError` with `status` 429. The current
numbers are in `await client.capabilities()` (`limits.rateLimits` and `limits.queue.byPlan`).

### Capture error codes

Credits are only spent on results: a capture that fails without output is charged 0 credits, and one that stops part-way because of the
request is charged only for the formats it delivered. Besides the general codes, captures can fail with
(`CaptureErrorCode`):

| Code                                                                                         | Cause                                                                         |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `TARGET_HTTP_ERROR`                                                                          | `failOn4xx` / `failOn5xx` matched; the message includes the status            |
| `SELECTOR_MISSING`, `SELECTOR_PRESENT`                                                       | `failIfSelectorMissing` / `failIfSelectorPresent` matched                     |
| `CONTENT_MATCHED`, `CONTENT_MISSING`                                                         | `failIfContentContains` / `failIfContentMissing` matched                      |
| `REQUEST_FAILED`                                                                             | a request matching `failIfRequestFailed` failed                               |
| `WAIT_FOR_SELECTOR_TIMEOUT`, `WAIT_FOR_SELECTOR_HIDDEN_TIMEOUT`, `WAIT_FOR_FUNCTION_TIMEOUT` | a wait timed out (a warning instead with `bestAttempt: true`)                 |
| `CLICK_SELECTOR_NOT_FOUND`, `HOVER_SELECTOR_NOT_FOUND`                                       | a `click` / `hover` target was not found (a warning with `bestAttempt: true`) |
| `PROXY_INVALID`, `PROXY_CONNECTION_FAILED`                                                   | the `proxy` server is invalid or not public, or the connection failed         |
| `PROXY_UNAVAILABLE`, `PROXY_BUDGET_EXCEEDED`                                                 | the managed proxy was down (0 credits), or the page moved more than 40 MB     |

## Capture Options

`CaptureOptions` (single captures) and `BatchCaptureOptions` (batches) share every output option
(`CaptureRenderOptions`). Formats: `png`, `jpeg`, `avif`, `webp`, `tiff`, `gif`, `pdf`, `video`,
`html`, `mhtml`, `markdown`, `text`, `metadata`, `elements`, `json`, `audit`, `accessibility`
(`CAPTURE_FORMATS`).
Request at most one image format per capture: the API refuses two or more with 400
`VALIDATION_ERROR`. WebP images are at most 16,383 device pixels and AVIF 16,384 on each side;
taller pages are scaled down with a warning (use `png` or `jpeg` for full resolution).

`accessibility` runs axe-core on the rendered page and lists its WCAG 2.2 A and AA problems by impact,
with the elements that have them (+1 credit). `needsReview` has what a person must decide. Content
inside iframes is not checked. An API key made before this format existed does not allow it: create a
new key.

```ts
const { extractedJson } = await client.capture({
  url: "https://example.com",
  formats: ["accessibility"],
});
for (const problem of extractedJson?.accessibility?.violations ?? []) {
  console.log(problem.impact, problem.rule, problem.nodes[0]?.selector);
}
```

| Group              | Options                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Failure conditions | `failOn4xx`, `failOn5xx`, `failIfSelectorMissing`, `failIfSelectorPresent`, `failIfContentContains`, `failIfContentMissing`, `failIfRequestFailed`            |
| Request blocking   | `blockUrls` (globs, `*` = any run of characters, case-insensitive), `blockResources` (`BLOCKABLE_RESOURCE_TYPES`), `blockAdsAndBanners`                       |
| Waiting            | `waitUntil` (`domcontentloaded` / `load` / `networkidle`), `waitForSelector`, `waitForSelectorHidden`, `waitForFunction`, `waitMs` (max 30000), `bestAttempt` |
| Page state         | `reducedMotion`, `disableAnimations`, `hover`, `click`, `clickAccept`, `hideSelectors`, `omitBackground`, `customCss`, `customJs`                             |
| Network identity   | `headers`, `cookies`, `userAgent`, `acceptLanguage`, `httpAuth`, `proxy`, `locale`, `timezone`, `geolocation`                                                 |
| Full page          | `fullPage`, `fullPageScrollDelayMs`, `fullPageScrollStepPx`, `fullPageMaxHeight` (max 20000)                                                                  |
| Output             | `watermark`, `resizeWidth`, `quality`, `extractSelectors`, `extractMode` (`text` / `detailed`), `redaction`, PDF and video options                            |
| Bot protection     | `stealth` (`off` / `auto` / `always`; paid plans, +1 credit when used)                                                                                        |
| Managed proxy      | `proxyMode` (`direct` / `always`; Pro plan and up), `proxyCountry` (`MANAGED_PROXY_COUNTRIES`, default `us`)                                                  |

The page itself is never blocked by `blockUrls` / `blockResources`. `headers`, `httpAuth` and
`proxy` credentials are never stored or echoed back.
`httpAuth` sends HTTP Basic credentials (no Digest). `proxy.server` must be `http://` or `socks5://`
(no `https://` proxies; socks5 proxies cannot take credentials) and resolve to a public IP.

```ts
const shot = await client.capture({
  url: "https://shop.example.com/pricing",
  formats: ["webp", "metadata", "json"],
  // Fail (0 credits) instead of returning an error page or a bot wall.
  failOn4xx: true,
  failOn5xx: true,
  failIfSelectorPresent: "#captcha",
  failIfContentContains: ["Access denied"],
  // Faster, steadier pages.
  blockResources: ["media", "font"],
  blockUrls: ["*googletagmanager.com*"],
  waitUntil: "load",
  waitForSelectorHidden: ".spinner",
  bestAttempt: true, // a wait that times out becomes a warning instead of a failure
  disableAnimations: true,
  clickAccept: true,
  hideSelectors: [".chat-widget"],
  watermark: { text: "PREVIEW", position: "bottom-right", opacity: 0.4 },
  extractSelectors: { price: ".price" },
  extractMode: "detailed",
});

console.log(shot.diagnostics?.warnings); // e.g. a bestAttempt wait that timed out
const meta = shot.extractedJson?.metadata;
console.log(meta?.httpStatus, meta?.openGraph?.["og:image"], meta?.fonts?.length);
// With extractMode "detailed" each key holds { text, html, attributes, bbox } matches.
const prices = shot.extractedJson?.json as DetailedExtractResult | undefined;
console.log(prices?.price[0]?.bbox);

// An MHTML web archive of the page.
const archive = await client.capture({ url: "https://example.com", formats: ["mhtml"] });
const mhtml = await client.downloadArtifact(archive.id, "mhtml"); // multipart/related bytes
```

Through Pixelhook's managed residential proxy, to see a site as visitors in another country do
(Pro plan and up). `proxyMode: "always"` adds 5 credits for the first 5 MB through the proxy, then 2
credits per further started MB (at most 75 more), billed by the bytes in
`diagnostics.network.proxyBytes`. The capture gets the country's locale, time zone and geolocation
unless you set them. It cannot be combined with `proxy`. A proxy outage fails as the free
`PROXY_UNAVAILABLE`; `capabilities().managedProxy` says whether the proxy is available and lists
its countries. Unpaid proxy traffic is limited per organization (`429 PROXY_RATE_LIMITED`).

```ts
const de = await client.capture({
  url: "https://shop.example.com",
  formats: ["png"],
  proxyMode: "always",
  proxyCountry: "de",
  stealth: "auto", // act like a person if a bot challenge appears (paid plans)
});

// What stealth and the proxy did, as one line and as structured fields.
console.log(de.diagnostics?.summary); // e.g. "stealth (auto): used, challenge cleared after retry; proxy (de): 1.2 MB"
console.log(de.diagnostics?.stealth?.challengeCleared, de.diagnostics?.network?.proxyBytes);
```

Behind a login or a corporate proxy:

```ts
await client.capture({
  url: "https://intranet.example.com/report",
  httpAuth: { username: "reporter", password: process.env.REPORT_PASSWORD! },
  proxy: { server: "http://proxy.example.com:3128", username: "u", password: "p" },
});
```

## Redaction

```ts
await client.capture({
  url: "https://example.com/account",
  formats: ["png", "markdown"],
  redaction: {
    emails: true,
    phones: true,
    creditCards: true,
    ssn: true,
    tokens: true,
    customRegex: "ORD-\\d{6}",
    maskSelectors: [".account-number"],
    failOnError: true,
  },
});
```

`customRegex` cannot always be applied: the pattern can be invalid or too slow, or the page can have
too much text. By default, the capture then completes with a warning in its `diagnostics`, and the
pattern did not redact the text. With `failOnError: true`, the capture fails with
`REDACTION_FAILED`, and you are not charged for it.

## HTML-to-PDF with Print Controls

```ts
const pdf = await client.capture({
  html: "<h1>Invoice #1042</h1><p>Total: $199.00</p>",
  formats: ["pdf"],
  pdfFormat: "A4",
  pdfPrintBackground: true,
  pdfMargin: { top: "24px", bottom: "24px", left: "16px", right: "16px" },
  pdfFooterTemplate:
    "<div style='font-size:8px;width:100%;text-align:center'>Page <span class='pageNumber'></span></div>",
});
```

## Batch Captures & Signed Render URLs

```ts
// Enqueue up to 50 URLs with optional webhook callback
const batch = await client.captureBatch({
  urls: ["https://stripe.com/pricing", "https://linear.app/pricing"],
  formats: ["avif", "markdown"],
  resizeWidth: 1280,
  webhookUrl: "https://api.myapp.com/webhooks/pixelhook",
});

const status = await client.getBatch(batch.batchId);

// Ask the API for an HMAC-signed <img> URL (v1). The link expires after `expiresInSeconds`
// (server default and documented maximum: 30 days); `cacheTtl` controls how long renders are cached.
const { signedUrl, htmlEmbed, expiresAt } = await client.signRenderUrl({
  url: "https://pixelhook.dev",
  format: "avif",
  resizeWidth: 1200,
  cacheTtl: 86400,
});
```

Batches accept every capture option, plus `byosUploadUrls` (one per URL) and `webhookSecret`.

## Locally Signed Render URLs

With a project **render signing key**, your server signs render URLs itself: no API request, no
latency, no rate limit. Create the key in the dashboard (Project Settings, render signing key) or
with `POST /api/v1/projects/:projectId/render-signing-key`; the secret (`prs_...`) is shown once.
Rotating the key invalidates every URL signed with the old one.

```ts
import { createSignedRenderUrl } from "@pixelhook/sdk";

const { signedUrl, htmlEmbed, expiresAt } = await createSignedRenderUrl(
  {
    url: "https://example.com/pricing",
    format: "avif", // png (default) | jpeg | avif | pdf
    resizeWidth: 1200,
    fullPage: false, // default
    colorScheme: "light", // default
    cacheTtl: 86400, // default, seconds
    expiresInSeconds: 7 * 86400, // default 30 days, at most 400 days (or expiresAt: Date)
    redaction: { emails: true },
  },
  {
    projectId: "proj_123",
    keyId: process.env.PIXELHOOK_RENDER_KEY_ID!, // rsk_...
    signingSecret: process.env.PIXELHOOK_RENDER_SECRET!, // prs_...
  },
);
```

Or configure the key once on the client (the URL then points at the client's `baseUrl`):

```ts
const signer = new PixelhookClient({
  apiKey: process.env.PIXELHOOK_API_KEY!,
  renderSigningKey: {
    keyId: process.env.PIXELHOOK_RENDER_KEY_ID!,
    secret: process.env.PIXELHOOK_RENDER_SECRET!,
    projectId: "proj_123", // optional default
  },
});
const { signedUrl: dashboardImage } = await signer.createSignedRenderUrl({
  url: "https://example.com",
});
```

`createSignedRenderUrl` uses the Web Crypto API (Node 18+, Deno, Bun, edge runtimes) and returns
a promise. It validates the input: `url` must be `http://` or `https://`, `format` one of `png`,
`jpeg`, `avif`, `pdf`, and the expiry in the future and at most 400 days ahead.

> **Security:** the signing secret must stay on your server. Never put it in a browser bundle,
> a mobile app or client-side environment variables (`NEXT_PUBLIC_*`, `VITE_*`): anyone who has it
> can create render URLs that spend your project's credits. Sign URLs on the server and send only
> the finished URL to the browser.

## Natural-Language Captures

```ts
// `method` is "llm" when a language model read the instruction, "heuristic" for keyword rules only.
const { config, method, warnings, estimatedCredits } = await client.translateInstruction(
  "full-page dark mode screenshot of https://stripe.com/pricing on an iPhone",
);
// `config` holds the capture parameters; add a `url` if `warnings` says none was found.
const shot = await client.capture({ url: "https://stripe.com/pricing", ...config });
```

If the project has a storage destination (Project Settings), a capture without `byosUploadUrl` is uploaded to it
and `shot.byosDelivery?.location` names the object (like `s3://bucket/key`).

## Capture Presets

A preset is a named set of capture options saved in a project (at most 20 per project). Pass its id
or name as `preset`; options in the request win over the preset's.

```ts
const { preset } = await client.createPreset({
  name: "Mobile dark",
  options: {
    deviceProfile: "iphone_15_pro",
    colorScheme: "dark",
    fullPage: true,
    formats: ["png"],
  },
});
const shot = await client.capture({ url: "https://example.com", preset: "Mobile dark" });
await client.captureBatch({ urls: ["https://a.example", "https://b.example"], preset: preset.id });

const { presets } = await client.listPresets(); // the API key's project, oldest first
await client.updatePreset(preset.id, {
  options: { deviceProfile: "pixel_8", colorScheme: "dark" },
});
await client.deletePreset(preset.id);
```

Presets never store `url`, `html`, delivery options (`webhookUrl`, `byosUploadUrl`, ...) or secrets
(`headers`, `cookies`, `httpAuth`, `proxy`); send those with each request. An unknown preset fails
with 404 `PRESET_NOT_FOUND`.

## Flows and Runs

A flow's `alertRules` (at most 10) are checked on every run. Alerts go to `alertEmails` (verified
members of the organization only), to the project alert routes (Slack channel, Linear team,
webhook) listed in `alertRouteIds`, or to both; neither is required on its own. Routes are opt-in:
a flow sends only to the route ids you list, and the default `[]` sends to none.
`listAlertRoutes(projectId)` returns the project's routes (`id`, `provider`, `name`, `enabled`,
`lastTriggeredAt`, `lastStatus`, `lastError`); routes are set up in the dashboard. Routes are
destinations only: the flow's `alertRules` decide when to alert. Slack and Linear alerts link the
run, and change alerts (`visual_change`, `content_change`, `selector_text`) attach the before, after
and difference screenshots. Flow runs upload to the project's storage destination (Project
Settings), if it has one.

`captureOptions` > `goal` says in plain language what the whole flow is for; self-healing reads it.
`captureOptions` also sets more capture options for every page (waits, failure conditions, request
blocking, page cleanup, full-page controls, watermark, `locale`, `timezone`, `geolocation`,
`stealth`, the managed proxy with `proxyMode` and `proxyCountry` (Pro plan and up; not on `audit` or
`comparison` flows), `videoDurationMs`, `scrollVideo`). `daily` and `weekly` schedules can run at a
local time: set `scheduleTimeOfDay` (`"09:30"`) and `scheduleTimezone` (`"America/New_York"`)
together. An
interactive flow captures its formats from the final page, and its `video` records the whole run,
billed by its recorded length; it refuses `videoDurationMs` and `scrollVideo` with
`400 VALIDATION_ERROR`. `updateFlow` also takes `enabled` to pause or resume the schedule.

```ts
const routes = await client.listAlertRoutes("proj_123");
const { flow } = await client.createFlow({
  projectId: "proj_123",
  name: "Checkout",
  mode: "interactive",
  startUrl: "https://shop.example.com",
  steps: [
    { type: "click", selector: "[data-testid='add-to-cart']", label: "Add to cart" },
    { type: "capture", label: "Cart" },
  ],
  alertRules: [{ type: "downtime" }, { type: "visual_change", thresholdPct: 2 }],
  alertEmails: ["oncall@example.com"],
  alertRouteIds: routes.map((route) => route.id),
  captureOptions: {
    goal: "Buy one item as a guest",
    waitForSelector: "#cart",
    hideSelectors: [".chat-widget"],
  },
});

// Pause the schedule.
await client.updateFlow(String(flow.id), { enabled: false });

// A daily check at 09:30 New York time, loaded from Germany through the managed proxy.
await client.createFlow({
  projectId: "proj_123",
  name: "Pricing (DE)",
  mode: "single_page",
  startUrl: "https://shop.example.com/pricing",
  schedule: "daily",
  scheduleTimeOfDay: "09:30",
  scheduleTimezone: "America/New_York",
  captureOptions: { proxyMode: "always", proxyCountry: "de", stealth: "auto" },
});

// Alerts raised by the flow's rules, newest first.
const { alerts } = await client.getFlowAlerts(String(flow.id), { limit: 20 });

// Page through runs (filters are applied by the server; limit max 200).
let offset = 0;
for (;;) {
  const page = await client.listRuns({
    projectId: "proj_123",
    status: "failed",
    limit: 100,
    offset,
  });
  for (const run of page.runs) console.log(run.id, run.status, run.errorMessage);
  offset += page.runs.length;
  if (page.runs.length === 0 || offset >= page.total) break;
}

// Pause a flow without deleting it (no scheduled runs; runs fail with 409 FLOW_PAUSED), then
// resume it. Pixelhook also pauses a flow after 5 failed runs in a row: then `pausedBy` is
// "failures" and `pausedReason` says why. Fix the flow before resuming it.
const { flow: paused } = await client.pauseFlow(String(flow.id));
console.log(paused.enabled, paused.pausedBy, paused.pausedReason);
await client.resumeFlow(String(flow.id));

const { deletedFlowId } = await client.deleteFlow(String(flow.id));

// Visual diff of a run against the previous run (PNG bytes; recorded when the flow has a change
// rule and an image format; 404 NO_DIFF when none was recorded).
const diffPng: Uint8Array = await client.getRunDiff(String(flow.id), "run_123");
```

## Stored Results

```ts
// Captures, newest first, one page at a time (limit 1-200), or all of them
const { captures, nextCursor } = await client.listCaptures({ limit: 50 });
if (nextCursor) await client.listCaptures({ limit: 50, cursor: nextCursor });
for await (const capture of client.iterateCaptures()) console.log(capture.id, capture.expired);

// Only some statuses. The loop can delete the captures it gets.
for await (const capture of client.iterateCaptures({ status: ["failed", "blocked"] })) {
  await client.deleteCapture(String(capture.id));
}

// Stop a job that is still queued or running (409 CAPTURE_FINISHED / RUN_FINISHED when it is done)
await client.cancelCapture("cap_123"); // refunds its credits; it ends as failed, CANCELLED
await client.cancelFlowRun("flow_123", "run_123"); // pages already captured are kept and charged

const { audits } = await client.listAudits("proj_123"); // newest first, at most 100
const { comparisons } = await client.listComparisons("proj_123");
await client.deleteAudit(audits[0].id);
await client.deleteComparison(comparisons[0].id);
await client.deleteCapture("cap_123"); // also deletes its stored artifacts

// Project webhook signing secret. These two need a signed-in project admin's session token
// (sess_...) as apiKey: with an API key they fail with 403 FORBIDDEN_ADMIN_ACTION. Passing your own
// webhookSecret with each job avoids needing the project secret.
// Rotating invalidates the old secret.
const { signingSecret } = await client.getWebhookSigningSecret("proj_123");
const rotated = await client.rotateWebhookSigningSecret("proj_123");
```

## Visual Reviews

Read the builds that your GitHub Actions uploaded. The API key needs the `capture` tool. Approving
changes needs a signed-in person, so the SDK has no method for it.

```ts
const { builds } = await client.listVisualReviewBuilds("proj_123"); // the newest of each branch
const { build, snapshots } = await client.getVisualReviewBuild(builds[0].id);
console.log(build.status, build.reviewUrl);
for (const s of snapshots.filter((s) => s.review === "rejected")) {
  console.log(s.group, s.name, s.reviewNote);
  if (s.diffUrl) await client.downloadVisualReviewImage(s.id, "diff"); // Uint8Array (PNG)
}
await client.cancelVisualReviewBuild("vb_123"); // only while it is queued or rendering
```

## Verifying Webhook Signatures

Pixelhook signs every webhook delivery, keyed with your webhook secret:
`X-Pixelhook-Signature-V2: sha256=<hex>` is an HMAC-SHA256 of `"<timestamp>.<raw body>"`, where
`<timestamp>` is the `X-Pixelhook-Timestamp` header (unix seconds). Because the timestamp is
signed, deliveries older than `toleranceSeconds` (default 300) are rejected, which blocks replays.

Each delivery also carries `X-Pixelhook-Event` and a unique `X-Pixelhook-Delivery-Id` you can use
to drop duplicates. Always verify against the **raw** body (not re-serialized JSON). Comparisons are
constant-time.

```ts
import express from "express";
import { verifyWebhook } from "@pixelhook/sdk";

app.post("/webhooks/pixelhook", express.raw({ type: "application/json" }), async (req, res) => {
  const ok = await verifyWebhook(
    req.body, // Buffer with the raw body
    req.headers, // or a fetch `Headers` object
    process.env.PIXELHOOK_WEBHOOK_SECRET!,
  );
  if (!ok) return res.status(401).end();
  const event = JSON.parse(req.body.toString("utf8"));
  // ...
  res.sendStatus(204);
});
```

The lower-level `verifyWebhookSignature(rawBody, signature, timestamp, secret, options?)` takes the
`X-Pixelhook-Signature-V2` and `X-Pixelhook-Timestamp` values explicitly; `options` is
`{ toleranceSeconds }`.

`verifyWebhook` and `verifyWebhookSignature` use the Web Crypto API, so it also works in edge runtimes and browsers.

### Webhook payloads

Events: `capture.completed`, `capture.failed`, `audit.completed`, `audit.failed`,
`comparison.completed`, `comparison.failed` and `batch.completed`. A blocked capture is sent as
`capture.failed` with `status: "blocked"`. A capture body is the full capture result plus `event`
and `jobId` (the same value as `id`, `cap_...`). Binary outputs (`image`, `pdf`, `video`, `mhtml`)
are objects `{ mime, base64, bytes }` (`video` adds `durationMs`, the recording's length); `html`,
`markdown` and `text` are strings. Each batch page
adds `batchId`, `batchIndex` and `url`, and the batch ends with
`{ event: "batch.completed", timestamp, data: { batchId, projectId, total, completed, failed, items } }`.

The SDK exports the types `WebhookPayload` (narrow it on `event`), `CaptureWebhookPayload`,
`JobWebhookPayload` and `BatchCompletedWebhookPayload`.

A project's Custom Webhook alert route receives Capture Flow alerts with the same signature headers,
keyed with the route's own secret, so `verifyWebhook` checks them too. Their body is
`AlertRouteWebhookPayload`: `{ source, eventType, title, summary, targetUrl, runUrl, metrics, timestamp }`,
where `eventType` is `downtime`, `visual_diff`, `audit_regression` or `test`.

```ts
import type { WebhookPayload } from "@pixelhook/sdk";

const event = JSON.parse(req.body.toString("utf8")) as WebhookPayload;
switch (event.event) {
  case "capture.completed":
  case "capture.failed": {
    const image = event.outputs.image; // { mime, base64, bytes } or undefined
    if (image) await fs.promises.writeFile(`${event.id}.png`, Buffer.from(image.base64, "base64"));
    break;
  }
  case "batch.completed":
    console.log(`${event.data.completed}/${event.data.total} pages done`);
    break;
}
```

## Security Notes

- `baseUrl` must use `https://`; plain `http://` is only accepted for `localhost` / `127.0.0.1`.
- Keep the render signing secret (`prs_...`) and your API key server-side; never ship either in
  browser bundles.
- `headers`, `httpAuth` and `proxy` credentials are sent to Pixelhook for the capture only; the API
  never stores or echoes them.
- Requests identify the SDK with `User-Agent` and `X-Pixelhook-Client: pixelhook-js/<version>`.

## Development / Testing

```bash
npm ci
npm test            # vitest: unit tests (mocked fetch) + integration tests (local node:http server)
npm run lint && npm run typecheck && npm run build   # typecheck also compiles the README examples
```

Tests live in `test/`; `test/helpers/fake-api.ts` emulates the Pixelhook REST contract on a random
loopback port, so no network access or API key is needed.

## Documentation

Full API reference, Capture Flows, and Hosted MCP Server docs: https://pixelhook.dev/docs

# pixelhook

Official zero-dependency Python SDK for the [Pixelhook](https://pixelhook.dev) Website Capture & Intelligence API.

## Installation

```bash
pip install pixelhook
```

Requires Python 3.9+ (uses only the Python standard library — zero external dependencies).

## Quickstart

```python
import os
from pixelhook import PixelhookClient

# timeout=60 seconds and max_retries=2 by default (see "Errors, Timeouts and Retries")
client = PixelhookClient(api_key=os.environ["PIXELHOOK_API_KEY"])

# Capture AVIF screenshot + Markdown in a single navigation. Captures are asynchronous:
# capture() submits the job and polls until it finishes (wait_timeout=600 seconds by default).
capture = client.capture(
    url="https://example.com",
    formats=["avif", "markdown"],
    resize_width=1280,
    full_page=True,
)
print(capture["pageTitle"], capture["extractedJson"]["markdown"])
image = client.download_artifact(capture["id"])  # bytes (AVIF)
```

Options such as `wait_for_selector`, `locale` and `timezone` work on every plan. PII redaction
needs the Pro plan or above (on Free and Starter the request is refused with 403):

```python
capture = client.capture(
    url="https://example.com",
    formats=["png", "markdown"],
    locale="en-GB",
    timezone="Europe/London",
    redaction={"emails": True, "phones": True, "ssn": True, "tokens": True},
)
```

`capture()` returns the stored capture record. Text outputs are in `extractedJson`; download
images, PDFs, videos, HTML and MHTML archives with `download_artifact(capture_id, kind=None)`
(`kind`: `"pdf"`, `"video"`, `"html"` or `"mhtml"`; the image when omitted).

To control polling yourself, call `submit_capture(...)` (same arguments). It returns
`{"id", "status": "queued", "statusUrl", "estimatedCredits"}`; read the status with
`get_capture(id)`. Pass `webhook_url` (and `webhook_secret`) to have the full result, with base64
`outputs`, POSTed to you when the job finishes. Zero-retention captures are never stored, so they
need `webhook_url` or `byos_upload_url`: use `submit_capture()` for them.

Audits, comparisons and flow runs work the same way: `audit()`, `compare()` and `run_flow()` wait
for the result; `submit_audit()`, `submit_comparison()` and `start_flow_run()` return at once, and
`get_audit()`, `get_comparison()` and `get_flow_run()` read the status.

When the organization, project or API key requires zero retention, an audit needs `webhook_url`
(otherwise `400 ZERO_RETENTION_DELIVERY_REQUIRED`). The report goes there and is not stored:
`audit()` then returns `zeroRetention: True` without `scores` and `findings`.

To embed a screenshot in a page (`<img src>`), use a signed render URL:
`create_signed_render_url()` signs it locally with a project render signing key (no network
request), `sign_render_url()` asks the API to sign it. It is the one synchronous, cached path. The
API refuses a target URL longer than 2000 characters or with a `|` in it, so
`create_signed_render_url()` raises `ValueError` for these: write `|` as `%7C`.

`redaction` accepts `emails`, `phones`, `credit_cards`, `ssn`, `tokens`, `custom_regex`,
`mask_selectors` and `fail_on_error` (camelCase keys work too). `custom_regex` cannot always be
applied: the pattern can be invalid or too slow, or the page can have too much text. By default, the
capture then completes with a warning in its `diagnostics`, and the pattern did not redact the text.
With `"fail_on_error": True`, the capture fails with `REDACTION_FAILED`, and you are not charged for it.

Video captures accept `video_duration_ms` and
`scroll_video`.

## Errors, Timeouts and Retries

Every failure raises `PixelhookError` with `status` (HTTP status, `0` when no response arrived),
`code` and, for JSON error responses, the parsed `body`. Client-side failures use the codes
`TIMEOUT`, `CONNECTION_ERROR` and `INVALID_RESPONSE`. When `capture()` finds that the capture ran but
failed, it raises with status 422, the capture's `errorCode` as `code`, and the record in
`err.body`. A job still running after `wait_timeout` raises code `JOB_TIMEOUT` (the job keeps
running: read it later with `get_capture()`, or stop it with `cancel_capture()`). The wait limit
counts from the submission and includes the retries of each poll.

`timeout` limits every wait on the connection in each attempt: connecting, and each read of the
response. It does not limit the attempt as a whole, so a response that keeps arriving slowly can
take longer.

When Pixelhook cannot be reached, or the connection breaks, the SDK raises
`PixelhookConnectionError` (a subclass of `PixelhookError`, `code == "CONNECTION_ERROR"`,
`status == 0`). It carries `phase` (`"request"`: no response arrived; `"response"`: the response
broke off), `attempts` (retries included) and the underlying exception as `cause` (and
`__cause__`).

```python
from pixelhook import PixelhookConnectionError, PixelhookError

try:
    client.capture(url="https://example.com", timeout_ms=20000)  # Free allows up to 20000
except PixelhookConnectionError as err:
    print(err.phase, err.attempts, err.cause)
except PixelhookError as err:
    print(err.status, err.code, err)
```

### Retries

Failed requests are retried up to `max_retries` times (default `2`; `0` disables retries). A
capture is never submitted (and charged) twice:

| Request                                                                                                                                           | Retried on                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `GET`, `DELETE`                                                                                                                                   | network errors, timeouts, HTTP 408, 429, 500, 502, 503, 504                                                            |
| Job submissions (`submit_capture`, `capture`, `capture_batch`, `submit_audit`, `audit`, `submit_comparison`, `compare`, `start_flow_run`, `run_flow`) | the same as `GET`, plus HTTP 409 `IDEMPOTENCY_KEY_IN_USE` (they send an `Idempotency-Key`)                             |
| Other `POST`, `PATCH`, `PUT`                                                                                                                      | HTTP 429, HTTP 503 with `Retry-After`, and connection failures before the request was sent (refused, DNS failure) only |

Job submissions send an `Idempotency-Key` header: a new UUID for every call, reused on that call's
retries. The API stores the first response for 24 hours and returns it (with
`Idempotent-Replayed: true`) to a retry, so a retry after a timeout or a connection reset never
creates a second job. Pass your own `idempotency_key` to make a submission safe to repeat across
processes or restarts, for example a job id from your database:

```python
client.submit_capture(url="https://example.com", idempotency_key="invoice-1042")
client.audit("https://example.com", idempotency_key="weekly-audit-2026-51")
```

The same key with a different request body raises 422 `IDEMPOTENCY_KEY_REUSED`. Other `POST`
requests are never retried after a connection reset or a timeout, because the server may already
have processed them. The delay before retry `n` (from 0) is `min(0.5 s * 2^n, 8 s)` plus up to
0.25 s of random jitter. A `Retry-After` header (seconds or an HTTP date) replaces it, capped at
60 seconds. The polling helpers (`capture()`, `wait_for_capture()`, `audit()`, `compare()`,
`run_flow()`) use the same retrying `GET`.

```python
patient = PixelhookClient(api_key=os.environ["PIXELHOOK_API_KEY"], max_retries=5)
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
return 429 `RATE_LIMITED` with `Retry-After`. The client retries 429 responses up to `max_retries` times, waiting
for `Retry-After`. If the retries are used up, it raises the error with `status` 429. The current
numbers are in `client.capabilities()` (`limits.rateLimits` and `limits.queue.byPlan`).

### Capture error codes

Credits are only spent on results: a capture that fails without output is charged 0 credits, and one that stops part-way because of the
request is charged only for the formats it delivered. Besides the general codes, captures can fail with
(`CAPTURE_ERROR_CODES`):

| Code                                                                                         | Cause                                                                         |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `TARGET_HTTP_ERROR`                                                                          | `fail_on_4xx` / `fail_on_5xx` matched; the message includes the status        |
| `SELECTOR_MISSING`, `SELECTOR_PRESENT`                                                       | `fail_if_selector_missing` / `fail_if_selector_present` matched               |
| `CONTENT_MATCHED`, `CONTENT_MISSING`                                                         | `fail_if_content_contains` / `fail_if_content_missing` matched                |
| `REQUEST_FAILED`                                                                             | a request matching `fail_if_request_failed` failed                            |
| `WAIT_FOR_SELECTOR_TIMEOUT`, `WAIT_FOR_SELECTOR_HIDDEN_TIMEOUT`, `WAIT_FOR_FUNCTION_TIMEOUT` | a wait timed out (a warning instead with `best_attempt=True`)                 |
| `CLICK_SELECTOR_NOT_FOUND`, `HOVER_SELECTOR_NOT_FOUND`                                       | a `click` / `hover` target was not found (a warning with `best_attempt=True`) |
| `PROXY_INVALID`, `PROXY_CONNECTION_FAILED`                                                   | the `proxy` server is invalid or not public, or the connection failed         |
| `PROXY_UNAVAILABLE`, `PROXY_BUDGET_EXCEEDED`                                                 | the managed proxy was down (0 credits), or the page moved more than 40 MB     |

## Capture Options

`submit_capture()` / `capture()` and `capture_batch()` take the same options (snake_case; sent as
the API's camelCase names). Formats: `png`, `jpeg`, `avif`, `webp`, `tiff`, `gif`, `pdf`, `video`,
`html`, `mhtml`, `markdown`, `text`, `metadata`, `elements`, `json`, `audit`, `accessibility`
(`CAPTURE_FORMATS`).
Request at most one image format per capture: the API refuses two or more with 400
`VALIDATION_ERROR`. WebP images are at most 16,383 device pixels and AVIF 16,384 on each side;
taller pages are scaled down with a warning (use `png` or `jpeg` for full resolution).

`accessibility` runs axe-core on the rendered page and lists its WCAG 2.2 A and AA problems by impact,
with the elements that have them (+1 credit). `needsReview` has what a person must decide. Content
inside iframes is not checked. An API key made before this format existed does not allow it: create a
new key.

```python
record = client.capture(url="https://example.com", formats=["accessibility"])
for problem in record["extractedJson"]["accessibility"]["violations"]:
    print(problem["impact"], problem["rule"], problem["nodes"][0]["selector"])
```

| Group              | Options                                                                                                                                                                 |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Failure conditions | `fail_on_4xx`, `fail_on_5xx`, `fail_if_selector_missing`, `fail_if_selector_present`, `fail_if_content_contains`, `fail_if_content_missing`, `fail_if_request_failed`   |
| Request blocking   | `block_urls` (globs, `*` = any run of characters, case-insensitive), `block_resources` (`BLOCKABLE_RESOURCE_TYPES`), `block_ads_and_banners`                            |
| Waiting            | `wait_until` (`domcontentloaded` / `load` / `networkidle`), `wait_for_selector`, `wait_for_selector_hidden`, `wait_for_function`, `wait_ms` (max 30000), `best_attempt` |
| Page state         | `reduced_motion`, `disable_animations`, `hover`, `click`, `click_accept`, `hide_selectors`, `omit_background`, `custom_css`, `custom_js`                                |
| Network identity   | `headers`, `cookies`, `user_agent`, `accept_language`, `http_auth`, `proxy`, `locale`, `timezone`, `geolocation`                                                        |
| Full page          | `full_page`, `full_page_scroll_delay_ms`, `full_page_scroll_step_px`, `full_page_max_height` (max 20000)                                                                |
| Output             | `watermark`, `resize_width`, `quality`, `extract_selectors`, `extract_mode` (`text` / `detailed`), `redaction`, PDF and video options                                   |
| Bot protection     | `stealth` (`off` / `auto` / `always`; paid plans, +1 credit when used)                                                                                                    |
| Managed proxy      | `proxy_mode` (`direct` / `always`; Pro plan and up), `proxy_country` (`MANAGED_PROXY_COUNTRIES`, default `us`)                                                            |

The page itself is never blocked by `block_urls` / `block_resources`. `headers`, `http_auth` and
`proxy` credentials are never stored or echoed back.
`http_auth` sends HTTP Basic credentials (no Digest). `proxy.server` must be `http://` or `socks5://`
(no `https://` proxies; socks5 proxies cannot take credentials) and resolve to a public IP.

```python
shot = client.capture(
    url="https://shop.example.com/pricing",
    formats=["webp", "metadata", "json"],
    # Fail (0 credits) instead of returning an error page or a bot wall.
    fail_on_4xx=True,
    fail_on_5xx=True,
    fail_if_selector_present="#captcha",
    fail_if_content_contains=["Access denied"],
    # Faster, steadier pages.
    block_resources=["media", "font"],
    block_urls=["*googletagmanager.com*"],
    wait_until="load",
    wait_for_selector_hidden=".spinner",
    best_attempt=True,  # a wait that times out becomes a warning instead of a failure
    disable_animations=True,
    click_accept=True,
    hide_selectors=[".chat-widget"],
    watermark={"text": "PREVIEW", "position": "bottom-right", "opacity": 0.4},
    extract_selectors={"price": ".price"},
    extract_mode="detailed",  # each match: {"text", "html", "attributes", "bbox"}
)
print(shot["diagnostics"]["warnings"])  # e.g. a best_attempt wait that timed out
# metadata adds httpStatus, responseHeaders, openGraph, twitter, icons and fonts.
meta = shot["extractedJson"]["metadata"]
print(meta["httpStatus"], meta["openGraph"].get("og:image"), len(meta["fonts"]))
print(shot["extractedJson"]["json"]["price"][0]["bbox"])

# An MHTML web archive of the page.
archive = client.capture(url="https://example.com", formats=["mhtml"])
mhtml = client.download_artifact(archive["id"], kind="mhtml")  # multipart/related bytes

# Through Pixelhook's managed residential proxy, as a visitor in Germany sees the site (Pro plan
# and up): +5 credits for the first 5 MB through the proxy, then +2 per further started MB (at
# most +75). The capture gets the country's locale, time zone and geolocation unless you set them.
# A proxy outage fails as the free PROXY_UNAVAILABLE; capabilities()["managedProxy"] says whether
# the proxy is available and lists its countries.
de = client.capture(
    url="https://shop.example.com",
    formats=["png"],
    proxy_mode="always",
    proxy_country="de",
    stealth="auto",  # act like a person if a bot challenge appears (paid plans)
)
# One line, e.g. "stealth (auto): used, challenge cleared after retry; proxy (de): 1.2 MB",
# plus the structured fields: stealth, network (proxyBytes), warnings, challengeDetected.
print(de["diagnostics"]["summary"], de["diagnostics"]["network"]["proxyBytes"])

# Behind HTTP auth or your own proxy (credentials are never stored).
client.capture(
    url="https://intranet.example.com/report",
    http_auth={"username": "reporter", "password": os.environ["REPORT_PASSWORD"]},
    proxy={"server": "http://proxy.example.com:3128", "username": "u", "password": "p"},
)
```

## HTML-to-PDF with Print Controls

```python
pdf = client.capture(
    html="<h1>Invoice #1042</h1><p>Total: $199.00</p>",
    formats=["pdf"],
    pdf_format="A4",
    pdf_print_background=True,
    pdf_margin={"top": "24px", "bottom": "24px", "left": "16px", "right": "16px"},
)
```

## Batch Captures & Signed Render URLs

```python
# Enqueue up to 50 URLs with optional webhook callback
batch = client.capture_batch(
    urls=["https://stripe.com/pricing", "https://linear.app/pricing"],
    formats=["avif", "markdown"],
    resize_width=1280,
    webhook_url="https://api.myapp.com/webhooks/pixelhook",
)
status = client.get_batch(batch["batchId"])

# Ask the API for an HMAC-signed <img> URL (v1). It expires after `expires_in_seconds`
# (server default and documented maximum: 30 days); `cache_ttl` controls how long renders are cached.
signed = client.sign_render_url(
    url="https://pixelhook.dev",
    format="avif",
    resize_width=1200,
    cache_ttl=86400,
)
print(signed["signedUrl"], signed["expiresAt"])
```

Batches accept every capture option as a keyword argument (for example `fail_on_4xx=True` or
`wait_until="load"`), plus `byos_upload_urls` (one per URL) and `webhook_secret`.

## Locally Signed Render URLs

With a project **render signing key**, your server signs render URLs itself: no API request, no
latency, no rate limit. Create the key in the dashboard (Project Settings, render signing key) or
with `POST /api/v1/projects/:projectId/render-signing-key`; the secret (`prs_...`) is shown once.
Rotating the key invalidates every URL signed with the old one.

```python
from pixelhook import create_signed_render_url

signed = create_signed_render_url(
    "https://example.com/pricing",
    project_id="proj_123",
    key_id=os.environ["PIXELHOOK_RENDER_KEY_ID"],  # rsk_...
    signing_secret=os.environ["PIXELHOOK_RENDER_SECRET"],  # prs_...
    format="avif",  # png (default) | jpeg | avif | pdf
    resize_width=1200,
    full_page=False,  # default
    color_scheme="light",  # default
    cache_ttl=86400,  # default, seconds
    expires_in_seconds=7 * 86400,  # default 30 days, at most 400 days (or expires_at=datetime)
    redaction={"emails": True},
)
print(signed["signedUrl"], signed["expiresAt"], signed["htmlEmbed"])
```

Or configure the key once on the client (the URL then points at the client's `base_url`):

```python
signer = PixelhookClient(
    api_key=os.environ["PIXELHOOK_API_KEY"],
    render_signing_key={
        "key_id": os.environ["PIXELHOOK_RENDER_KEY_ID"],
        "secret": os.environ["PIXELHOOK_RENDER_SECRET"],
        "project_id": "proj_123",  # optional default
    },
)
url = signer.create_signed_render_url("https://example.com")["signedUrl"]
```

Signing uses `hmac` / `hashlib` and makes no network request. The input is validated (`ValueError`):
`url` must be `http://` or `https://`, `format` one of `png`, `jpeg`, `avif`, `pdf`, and the expiry
in the future and at most 400 days ahead.

> **Security:** the signing secret must stay on your server. Never send it to a browser, a mobile
> app or front-end code: anyone who has it can create render URLs that spend your project's
> credits. Sign URLs on the server and send only the finished URL to the client.

## Natural-Language Captures

```python
t = client.translate_instruction(
    "full-page dark mode screenshot of https://stripe.com/pricing on an iPhone"
)
# t["method"] is "llm" when a language model read the instruction, "heuristic" for keyword rules only.
# t["config"] holds camelCase capture parameters; t["warnings"] says if no URL was found.
print(t["method"], t["estimatedCredits"], t["config"])

# Submit the config as it is. Keyword arguments passed alongside it win.
shot = client.capture(config=t["config"], formats=["png", "markdown"])
```

`capture()` and `submit_capture()` take `config=` as a mapping of capture options with the API's
camelCase names (`{"deviceProfile": "iphone_15_pro", "fullPage": True}`); snake_case names
(`device_profile`) work too.

If the project has a storage destination (Project Settings), a capture without `byos_upload_url` is uploaded to it
and the record's `byosDelivery["location"]` names the object (like `s3://bucket/key`).

## Capture Presets

A preset is a named set of capture options saved in a project (at most 20 per project). Pass its
id or name as `preset`; options in the request win over the preset's.

```python
preset = client.create_preset(
    "Mobile dark",
    {"device_profile": "iphone_15_pro", "color_scheme": "dark", "full_page": True},
)["preset"]
shot = client.capture(url="https://example.com", preset="Mobile dark")
client.capture_batch(["https://a.example", "https://b.example"], preset=preset["id"])

presets = client.list_presets()["presets"]  # the API key's project, oldest first
client.update_preset(preset["id"], options={"deviceProfile": "pixel_8", "colorScheme": "dark"})
client.delete_preset(preset["id"])
```

Option names may be camelCase or snake_case. Presets never store `url`, `html`, delivery options
(`webhook_url`, `byos_upload_url`, ...) or secrets (`headers`, `cookies`, `http_auth`, `proxy`);
send those with each request. Without a preset, `capture()` sends the defaults
`formats=["png"]`, `device_profile="desktop"`, `full_page=False` and `color_scheme="light"`; with
one it sends only the options you pass, so the preset's values apply. An unknown preset fails with
404 `PRESET_NOT_FOUND`.

## Flows and Runs

A flow's `alertRules` (at most 10) are checked on every run. Alerts go to `alertEmails` (verified
members of the organization only), to the project alert routes (Slack channel, Linear team,
webhook) listed in `alertRouteIds`, or to both; neither is required on its own. Routes are opt-in:
a flow sends only to the route ids you list, and the default `[]` sends to none.
`list_alert_routes(project_id)` returns the project's routes (`id`, `provider`, `name`,
`enabled`, `lastTriggeredAt`, `lastStatus`, `lastError`); routes are set up in the dashboard.
Routes are destinations only: the flow's `alertRules` decide when to alert. Slack and Linear alerts
link the run, and change alerts (`visual_change`, `content_change`, `selector_text`) attach the
before, after and difference screenshots. Flow runs upload to the project's storage destination
(Project Settings), if it has one.

`captureOptions` > `goal` says in plain language what the whole flow is for; self-healing reads it.
`captureOptions` also sets more capture options for every page (waits, failure conditions, request
blocking, page cleanup, full-page controls, watermark, `locale`, `timezone`, `geolocation`,
`stealth`, the managed proxy with `proxyMode` and `proxyCountry` (Pro plan and up; not on `audit` or
`comparison` flows), `videoDurationMs`, `scrollVideo`). `daily` and `weekly` schedules can run at a
local time: set `scheduleTimeOfDay` (`"09:30"`) and `scheduleTimezone` (`"America/New_York"`)
together. An
interactive flow captures its formats from the final page, and its `video` records the whole run,
billed by its recorded length; it refuses `videoDurationMs` and `scrollVideo` with
`400 VALIDATION_ERROR`. `update_flow` also takes `enabled` to pause or resume the schedule.

```python
flow = client.create_flow(
    {
        "projectId": "proj_123",
        "name": "Checkout",
        "mode": "interactive",
        "startUrl": "https://shop.example.com",
        "steps": [
            {"type": "click", "selector": "[data-testid='add-to-cart']", "label": "Add to cart"},
            {"type": "capture", "label": "Cart"},
        ],
        "alertRules": [{"type": "downtime"}, {"type": "visual_change", "thresholdPct": 2}],
        "alertEmails": ["oncall@example.com"],
        "alertRouteIds": [route["id"] for route in client.list_alert_routes("proj_123")],
        "captureOptions": {"waitForSelector": "#cart", "hideSelectors": [".chat-widget"]},
    }
)["flow"]

client.update_flow(flow["id"], {"enabled": False})  # pause the schedule

# A daily check at 09:30 New York time, loaded from Germany through the managed proxy.
client.create_flow(
    {
        "projectId": "proj_123",
        "name": "Pricing (DE)",
        "mode": "single_page",
        "startUrl": "https://shop.example.com/pricing",
        "schedule": "daily",
        "scheduleTimeOfDay": "09:30",
        "scheduleTimezone": "America/New_York",
        "captureOptions": {"proxyMode": "always", "proxyCountry": "de", "stealth": "auto"},
    }
)

# Alerts raised by the flow's rules, newest first.
alerts = client.get_flow_alerts(flow["id"], limit=20)["alerts"]

# Page through runs (filters are applied by the server; limit max 200).
offset = 0
while True:
    page = client.list_runs("proj_123", status="failed", limit=100, offset=offset)
    for run in page["runs"]:
        print(run["id"], run["status"], run["errorMessage"])
    offset += len(page["runs"])
    if not page["runs"] or offset >= page["total"]:
        break

# Pause a flow without deleting it (no scheduled runs; runs raise FLOW_PAUSED), then resume it.
# Pixelhook also pauses a flow after 5 failed runs in a row: then pausedBy is "failures" and
# pausedReason says why. Fix the flow before resuming it.
paused = client.pause_flow(flow["id"])["flow"]
print(paused["enabled"], paused["pausedBy"], paused["pausedReason"])
client.resume_flow(flow["id"])

client.delete_flow(flow["id"])  # {"ok": True, "deletedFlowId": ...}

# Visual diff of a run against the previous run (PNG bytes; recorded when the flow has a change
# rule and an image format; 404 NO_DIFF when none was recorded).
diff_png = client.get_run_diff(flow["id"], "run_123")
```

## Stored Results

```python
# Captures, newest first, one page at a time (limit 1-200), or all of them
page = client.list_captures(limit=50)
if page["nextCursor"]:
    client.list_captures(limit=50, cursor=page["nextCursor"])
for capture in client.iter_captures():
    print(capture["id"], capture["expired"])

# Only some statuses. The loop can delete the captures it gets.
for capture in client.iter_captures(status=["failed", "blocked"]):
    client.delete_capture(capture["id"])

# Stop a job that is still queued or running (409 CAPTURE_FINISHED / RUN_FINISHED when it is done)
client.cancel_capture("cap_123")  # refunds its credits; it ends as failed, CANCELLED
client.cancel_flow_run("flow_123", "run_123")  # pages already captured are kept and charged

audits = client.list_audits("proj_123")["audits"]  # newest first, at most 100
comparisons = client.list_comparisons("proj_123")["comparisons"]
client.delete_audit(audits[0]["id"])
client.delete_comparison(comparisons[0]["id"])
client.delete_capture("cap_123")  # also deletes its stored artifacts

# Project webhook signing secret. These two need a signed-in project admin's session token
# (sess_...) as api_key: with an API key they fail with 403 FORBIDDEN_ADMIN_ACTION. Passing your own
# webhook_secret with each job avoids needing the project secret. Rotating invalidates the old secret.
secret = client.get_webhook_signing_secret("proj_123")["signingSecret"]
rotated = client.rotate_webhook_signing_secret("proj_123")
```

## Visual Reviews

Read the builds that your GitHub Actions uploaded. The API key needs the `capture` tool. Approving
changes needs a signed-in person, so the SDK has no method for it.

```python
builds = client.list_visual_review_builds("proj_123")["builds"]  # the newest of each branch
review = client.get_visual_review_build(builds[0]["id"])
print(review["build"]["status"], review["build"]["reviewUrl"])
for s in review["snapshots"]:
    if s["review"] == "rejected":
        print(s["group"], s["name"], s["reviewNote"])
        if s["diffUrl"]:
            client.download_visual_review_image(s["id"], "diff")  # PNG bytes
client.cancel_visual_review_build("vb_123")  # only while it is queued or rendering
```

## Verifying Webhook Signatures

Pixelhook signs every webhook delivery, keyed with your webhook secret:
`X-Pixelhook-Signature-V2: sha256=<hex>` is an HMAC-SHA256 of `"<timestamp>.<raw body>"`, where
`<timestamp>` is the `X-Pixelhook-Timestamp` header (unix seconds). Because the timestamp is
signed, deliveries older than `tolerance_seconds` (default 300) are rejected, which blocks replays.

Each delivery also carries `X-Pixelhook-Event` and a unique `X-Pixelhook-Delivery-Id` you can use
to drop duplicates. Always verify against the **raw** body bytes. Comparisons are constant-time.

```python
from pixelhook import verify_webhook


# Flask example
@app.post("/webhooks/pixelhook")
def pixelhook_webhook():
    if not verify_webhook(
        request.get_data(),  # raw bytes
        request.headers,
        os.environ["PIXELHOOK_WEBHOOK_SECRET"],
    ):
        abort(401)
    event = request.get_json()
    ...
    return "", 204
```

The lower-level `verify_webhook_signature(raw_body, signature, timestamp, secret,
tolerance_seconds=300)` takes the `X-Pixelhook-Signature-V2` and `X-Pixelhook-Timestamp` values
explicitly. Pass `tolerance_seconds=None` (or `0`) to skip the freshness check.

```python
from pixelhook import verify_webhook_signature

ok = verify_webhook_signature(
    request.get_data(),
    request.headers["X-Pixelhook-Signature-V2"],
    request.headers["X-Pixelhook-Timestamp"],
    os.environ["PIXELHOOK_WEBHOOK_SECRET"],
)
```

### Webhook payloads

Events: `capture.completed`, `capture.failed`, `audit.completed`, `audit.failed`,
`comparison.completed`, `comparison.failed` and `batch.completed`. A blocked capture is sent as
`capture.failed` with `status: "blocked"`. A capture body is the full capture result plus `event`
and `jobId` (the same value as `id`, `cap_...`). Binary outputs (`image`, `pdf`, `video`, `mhtml`)
are objects `{ mime, base64, bytes }` (`video` adds `durationMs`, the recording's length); `html`,
`markdown` and `text` are strings. Each batch page
adds `batchId`, `batchIndex` and `url`, and the batch ends with
`{ event: "batch.completed", timestamp, data: { batchId, projectId, total, completed, failed, items } }`.

```python
import base64

event = request.get_json()
if event["event"] in ("capture.completed", "capture.failed"):
    image = event.get("outputs", {}).get("image")  # {"mime", "base64", "bytes"} or None
    if image:
        with open(f"{event['id']}.png", "wb") as f:
            f.write(base64.b64decode(image["base64"]))
elif event["event"] == "batch.completed":
    print(event["data"]["completed"], "of", event["data"]["total"], "pages done")
```

A project's Custom Webhook alert route receives Capture Flow alerts with the same signature
headers, keyed with the route's own secret, so `verify_webhook` checks them too. Their body is
`{ source, eventType, title, summary, targetUrl, runUrl, metrics, timestamp }`, where `eventType`
is `downtime`, `visual_diff`, `audit_regression` or `test`. `summary` can contain page text: treat
it as untrusted.

## Security Notes

- `base_url` must use `https://`; plain `http://` is only accepted for `localhost` / `127.0.0.1`.
- Keep the render signing secret (`prs_...`) and your API key server-side; never ship either to
  browsers or apps.
- `headers`, `http_auth` and `proxy` credentials are sent to Pixelhook for the capture only; the
  API never stores or echoes them.
- Requests identify the SDK with `User-Agent` and `X-Pixelhook-Client: pixelhook-python/<version>`.
- Redirects are followed, but your API key (`Authorization` header) is never forwarded to a
  different origin (e.g. when artifact downloads redirect to object storage).

## Development / Testing

The test-suite uses only the standard library (`unittest`) and needs no network access or API key:

```bash
cd sdks/python
python -m unittest discover -s tests -v   # or: pytest tests
```

`tests/test_client_unit.py`, `tests/test_retries.py` and `tests/test_render_signing.py` use a mock
transport; `tests/test_client_integration.py` runs the client against a real `http.server` thread
emulating the Pixelhook API (`tests/_support.py`).
Lint with `ruff check .` (`pip install -e ".[dev]"`).

## Documentation

Full API reference, Capture Flows, and Hosted MCP Server docs: https://pixelhook.dev/docs

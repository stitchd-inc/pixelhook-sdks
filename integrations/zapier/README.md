# Pixelhook for Zapier

This folder holds the Zapier app for [Pixelhook](https://pixelhook.dev), the website capture API.
With it, a Zap can take a screenshot or PDF of a page, read a page as Markdown, run a saved Capture
Flow, and start when a capture completes or a flow alert fires. The app is built with the
[Zapier Platform CLI](https://github.com/zapier/zapier-platform) (`zapier-platform-core` 19, plain
JavaScript).

## Connect an account

Users connect with one field:

| Field    | Required | Notes                                                                                              |
| -------- | -------- | -------------------------------------------------------------------------------------------------- |
| API Key  | Yes      | A project API key (`pl_live_...`) from the Pixelhook dashboard.                                      |

The app always calls `https://pixelhook.dev`. A key belongs to one project, so there is no project field. Zapier checks the connection with
`GET /api/v1/flows`. The connection label shows the key type and its last 4 characters, for
example `pl_live_…a1b2`.

Every request sends `Authorization: Bearer <key>` and `X-Pixelhook-Client: pixelhook-zapier/<version>`.

## Actions

| Action                | What it does                                                                                                                                                                                                                                          |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Capture Website**   | Captures a URL or raw HTML. Options: formats (png, jpeg, webp, avif, tiff, gif, pdf, video, html, mhtml, markdown, text, metadata, elements, json, audit, accessibility), device, full page, wait for selector, block ads and cookie banners, color scheme, stealth (`off`, `auto`, `always`; paid plans), managed residential proxy (Proxy Mode `always` and Proxy Country; Pro plan and up), preset. Returns the record, a `diagnosticsSummary` (what stealth and the proxy did, for example `stealth (auto): used, challenge cleared; proxy (de): 1.2 MB`), the results of the markdown, text, metadata, elements, json, audit and accessibility formats in fields with the same names (audit and accessibility add 1 credit each) and a `file` (the image, or else the PDF) that later steps can upload to Google Drive, S3, email and so on. |
| **Extract Markdown**  | Renders a page and returns `markdown`, `title` and `finalUrl`.                                                                                                                                                                                         |
| **Run Flow**          | Starts a run of a saved Capture Flow (chosen from a dropdown) and returns the run: status, pages captured, credits, errors and capture IDs.                                                                                                             |

### Results of the json format

The names in Extract Selectors become the fields, for example `json` > `price`. Each field is a list
with the text of up to 50 matches. Zapier knows these fields only after you test the step.

### How actions wait for results

Zapier stops a step after about 30 seconds. Each action submits its job, then checks the status
for up to 25 seconds (after 1, 2, 4, then every 5 seconds).

- When the job finishes in time, the step returns the result.
- When the job is still running, the step returns the record with status `queued` or `running` and
  a `note` that says what to do. Add a Delay step and then **Find Capture** to get the result
  later, or use the **New Completed Capture** or **New Flow Run** trigger.
- When a status check fails (a rate limit, a server or network error), the step does not fail: a
  failed step can run again and start a second job. It checks again, and when time runs out it
  returns the record with a `note` that gives the reason.
- When a capture ends `failed` or `blocked`, the step fails with the error code and
  message, for example `Capture cap_123 failed: The page returned HTTP 503. (TARGET_HTTP_ERROR)`.
  A flow run that fails is returned with `status: failed` and its `errorMessage`, so you can filter
  on it.

### Retries and duplicate jobs

Actions send an `Idempotency-Key` header only when you fill in the optional **Idempotency Key**
field. Map a unique value from the trigger, such as a row ID, and a replayed or repeated step gets
the first job back instead of starting (and charging for) a second one. Pixelhook keeps a key for
24 hours. The app prefixes the key with the job type (`capture-`, `flow_run-`, ...), so one row ID can
be used by several actions.

The app removes spaces around the value. A value with spaces inside it or non-ASCII characters, or one
that makes the key longer than 255 characters, is sent as a SHA-256 hash, so two different values never
share a key.

With the field empty, every step starts a new job. The app does not make up a key from the inputs:
that would hand an old result to a Zap that captures the same page, or runs the same flow, twice in
a row on purpose.

### Presets

The API lets every value in a request override the preset. The Zap editor fills in Formats (`png`),
Device (`desktop`), Full Page (no) and Block Ads and Cookie Banners (no), and does not tell the app
if the user chose them. So, with a **Preset**, Capture Website leaves out these fields when they
still have these values, and the preset decides. To use one of these values in place of the
preset's, choose the field in **Override Preset**. Without a preset, all values are sent.

## Searches

| Search           | What it does                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------ |
| **Find Capture** | Finds a capture by ID. Returns status, title, URLs, format results, credits, errors and diagnostics summary. |

## Triggers

All triggers are polling triggers. Items come newest first and each has a unique `id`, which
Zapier uses to find new items.

| Trigger                   | What it does                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------- |
| **New Completed Capture** | Starts when a capture in the project completes (`GET /api/v1/captures?status=completed`). Each poll reads the captures of the last hour, at most 500. |
| **New Flow Run**          | Starts when a run of the chosen flow finishes (completed, failed or blocked). Runs in progress are skipped, so each run triggers once, with its result. |
| **New Flow Alert**        | Starts when an alert rule of the chosen flow fires or recovers. Optional filter: Triggered or Recovered. |
| List Flows (hidden)       | Fills the flow dropdowns.                                                                               |
| List Captures (hidden)    | Fills the capture dropdown of Find Capture with the 100 newest captures, without expired ones.          |

The capture list has no format results (such as Markdown, metadata or audit scores) or diagnostics, so **New Completed Capture** does not offer
them (the keys stay in its output, always empty, for Zaps that already map them). Use **Find
Capture** with the capture ID to get them. `hasArtifact` tells if the capture has a stored file.

## Errors

The app reads Pixelhook's error body (`{ "error": { "code", "message" } }`) and shows the message
and code in Zapier:

- 401, and 403 for a revoked or expired key: an authentication error that tells the user to check the
  key. Zapier then shows the connection as broken.
- Other 403s (a plan limit, a workspace policy, a key without this permission): `<message> (<code>)`. The
  connection stays connected.
- 429 (`QUEUE_FULL`, `RATE_LIMITED`, `PROXY_RATE_LIMITED`) before a job was accepted: a Zapier `ThrottledError` with the
  `Retry-After` delay, so Zapier tries again later.
- 409 `FLOW_PAUSED`: "This Capture Flow is paused, so it cannot run. Resume it in the Pixelhook
  dashboard, then try again."
- Anything else: `<message> (<code>)`.

A capture that fails after it was accepted fails the step with the capture's error code, for
example `PROXY_UNAVAILABLE` (the managed proxy was down; no credits charged) or
`PROXY_BUDGET_EXCEEDED` (the page went over the 40 MB managed-proxy limit). Combining Proxy Mode
`always` with a proxy of your own (in a preset) is refused with `VALIDATION_ERROR`.

## Local development

You need Node.js 18 or later and npm.

```bash
cd integrations/zapier
npm install
npm test           # jest + nock, no network needed
npm run validate   # schema check; the online checks need a Zapier login and network access
```

The tests mock the Pixelhook API with [nock](https://github.com/nock/nock). They cover the
connection test, error mapping, capture polling, failed captures, the timeout case, Run Flow
(including `FLOW_PAUSED`), Find Capture and the output of each trigger.

To try the app against the real API, use the Zapier CLI's `invoke` command:

```bash
npx zapier-platform invoke auth start      # asks for the API key and stores it in .env
npx zapier-platform invoke create capture --inputData '{"url":"https://example.com","formats":["png"]}'
npx zapier-platform invoke trigger completed_capture
```

`.env` holds your key. It is in `.gitignore`; do not commit it.

The CLI command is `zapier-platform` in CLI version 19 (older versions call it `zapier`). It is a dev
dependency, so `npx zapier-platform ...` works in this folder. You can also install it globally:
`npm install -g zapier-platform-cli`.

## File layout

```
index.js                     app definition (auth, middleware, triggers, creates, searches)
authentication.js            API key, connection test
hydrators.js                 downloads capture files for later Zap steps
lib/common.js                headers, error handling, polling, shared fields and samples
creates/                     Capture Website, Extract Markdown, Run Flow
searches/capture.js          Find Capture
triggers/                    New Completed Capture, New Flow Run, New Flow Alert, List Flows, List Captures
test/app.test.js             jest tests
```

## Blank fields

The app sets `flags.cleanInputData` to `false`, so Zapier does not remove empty strings, `null` and
empty lists from `bundle.inputData`. Code in `perform` must treat those values as "not set".

## Push and publish

1. Log in to Zapier (once per machine):

   ```bash
   npx zapier-platform login
   ```

2. Register the app (once). This creates the app in your Zapier developer account and writes its
   ID to `.zapierapprc`:

   ```bash
   npx zapier-platform register "Pixelhook"
   ```

3. Push a version. This runs the validation, builds the app and uploads it:

   ```bash
   npx zapier-platform push
   ```

   The version comes from `version` in `package.json`. Change it before you push a new version.
   You and your team can now use the app in your own Zaps (it is private).

4. Test the app in the Zap editor with a real Pixelhook account. Build at least one Zap with each
   trigger and action.

5. Publish it. In the [Zapier developer platform](https://developer.zapier.com), open the app, fill
   in the listing details (logo, description, category, homepage) and select **Publish** to submit
   it for review. Zapier reviews the app and lists it in the public App Directory when it is
   approved. To give users a new version later, push it and then promote it:

   ```bash
   npx zapier-platform promote 1.0.1
   npx zapier-platform migrate 1.0.0 1.0.1   # moves existing Zaps to the new version
   ```

Commit `package-lock.json`. Do not commit `.zapierapprc` (it is in `.gitignore`), `.env` or
`build/`.

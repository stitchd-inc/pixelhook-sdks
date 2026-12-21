# n8n-nodes-pixelhook

This package adds [Pixelhook](https://pixelhook.dev) to [n8n](https://n8n.io/). Pixelhook is a website capture API. It turns a URL or HTML into screenshots, PDFs, video, Markdown, text, metadata and more.

The package has two nodes:

- **Pixelhook**: captures pages, extracts Markdown, runs monitoring flows, compares devices, audits sites and translates plain-language requests. AI agents can use it as a tool.
- **Pixelhook Trigger**: starts a workflow when Pixelhook sends a job result to a webhook.

[Installation](#installation) · [Credentials](#credentials) · [Operations](#operations) · [Trigger setup](#trigger-setup) · [Development](#development) · [Publishing](#publishing-to-npm) · [Verification](#submitting-for-n8n-verification)

## Installation

On a self-hosted n8n instance:

1. Go to **Settings** > **Community Nodes**.
2. Click **Install**.
3. Enter `n8n-nodes-pixelhook` and accept the risk notice.
4. Click **Install**. The Pixelhook nodes appear in the nodes panel.

You need an n8n owner or admin account to install community nodes. On n8n Cloud, only verified community nodes are available. See [Submitting for n8n verification](#submitting-for-n8n-verification).

For more detail, read n8n's [community node installation guide](https://docs.n8n.io/integrations/community-nodes/installation/).

## Credentials

The Pixelhook node uses the **Pixelhook API** credential.

| Field    | Value                                                                                   |
| -------- | --------------------------------------------------------------------------------------- |
| API Key  | A project API key, `pl_live_...` or `pl_agent_...`. Create it in the Pixelhook dashboard. |
| Base URL | `https://pixelhook.dev`. Change it only for a staging or self-hosted Pixelhook.           |

API keys belong to one project. All captures, flows and jobs that the node creates or reads are in that project.

When you save the credential, n8n tests it with `GET /api/v1/flows`. If the test fails, check the key and the base URL.

The node sends the key as `Authorization: Bearer <key>` and identifies itself with `X-Pixelhook-Client: pixelhook-n8n/<version>`.

## Operations

### Capture

| Operation         | What it does                                                                                                                 |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Create            | Captures a URL or HTML. Can wait for the result and download the file.                                                       |
| Get               | Gets a capture: status, title, final URL, credits, `diagnostics` and extracted content (`extractedJson`).                    |
| Get Many          | Lists finished captures, newest first. Use **Return All** or **Limit**, and filter by status (completed, failed or blocked). |
| Delete            | Deletes a capture and its stored files.                                                                                      |
| Download Artifact | Downloads a stored file (image, PDF, video, HTML or MHTML) into a binary field.                                              |

**Create** fields:

- **Source**: URL or HTML.
- **Formats**: any of PNG, JPEG, AVIF, WebP, TIFF, GIF, PDF, Video, HTML, MHTML, Markdown, Text, Metadata, Elements and JSON. Choose at most one image format. The JSON format needs `extractSelectors` in **Additional Options (JSON)**.
- **Device**: `desktop`, `desktop_1440p`, `desktop_4k`, `laptop`, `ipad_pro`, `iphone_15_pro` or `pixel_8`.
- **Full Page**: capture the whole scrollable page.
- **Wait for Completion** (default on): the node polls the capture every 1 to 5 seconds until it finishes or **Timeout (Seconds)** passes (default 120).
- **Download File** (default on): puts the image into a binary field. If you chose no image format, the node downloads the PDF, or else the video. **Put Output File in Field** sets the field name (default `data`).
- **Options**: Block Ads and Banners, Color Scheme, Preset, Proxy Mode, Proxy Country, Stealth, Wait for Selector, Idempotency Key, and **Additional Options (JSON)**.
  - **Stealth** (`off`, `auto` or `always`): for bot-protected sites, on paid plans. `auto` acts like a person only when the page is a bot challenge; `always` does it on every page. It costs 1 extra credit when stealth was used and never solves CAPTCHAs.
  - **Proxy Mode** `always`: loads the page through Pixelhook's managed residential proxy (Pro plan and up). It adds 5 credits for the first 5 MB through the proxy, then 2 per further MB, at most 75. It cannot be combined with your own `proxy`.
  - **Proxy Country**: the proxy's exit country (default `us`). It needs Proxy Mode `always`. The page also gets that country's locale, time zone and location unless you set them.

**Additional Options (JSON)** takes any other capture option with camelCase keys. For example:

```json
{ "waitMs": 2000, "resizeWidth": 800, "failOn4xx": true, "webhookUrl": "https://n8n.example.com/webhook/..." }
```

Fields that you set in the node win over the same keys in the JSON.

The finished capture has a `diagnostics` object: `summary` (one line, for example `stealth (auto): used, challenge cleared; proxy (de): 1.2 MB`), `stealth`, `network`, `warnings` and `challengeDetected`.

If a capture ends `failed` or `blocked`, the node stops with an error that contains the Pixelhook error code, for example `PROXY_UNAVAILABLE` or `PROXY_BUDGET_EXCEEDED` for the managed proxy. Failed captures are not charged. If you turn on **Settings** > **On Error** > **Continue**, the node outputs `{ error, code, capture }` instead.

### Markdown

| Operation | What it does                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------ |
| Extract   | Captures a URL as Markdown and returns `markdown`, `title`, `finalUrl`, `creditsCharged` and `diagnosticsSummary`. |

This operation always waits for the result.

### Flow

| Operation  | What it does                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------- |
| Get Many   | Lists the flows of the project.                                                                     |
| Run        | Starts a flow run now. Turn on **Wait for Completion** to return the finished run and its captures. |
| Get Run    | Gets a run and its captures.                                                                        |
| Pause      | Stops a flow from running on its schedule.                                                          |
| Resume     | Lets a paused flow run on its schedule again.                                                       |
| Get Alerts | Gets the recent alerts of a flow, one item per alert.                                               |

Running a paused flow fails with `FLOW_PAUSED`. A run that finishes with status `failed` is returned as data, not as an error. Check `run.status`.

### Comparison

| Operation | What it does                                                                    |
| --------- | ------------------------------------------------------------------------------- |
| Create    | Captures one URL on two to four devices and compares them. Can wait for results. |
| Get       | Gets a comparison and its results.                                              |

### Audit

| Operation | What it does                                                 |
| --------- | ------------------------------------------------------------ |
| Create    | Audits a website. Can wait for the report.                   |
| Get       | Gets an audit report.                                        |

### Instruction

| Operation | What it does                                                                                                      |
| --------- | ----------------------------------------------------------------------------------------------------------------- |
| Translate | Turns a request such as "full-page dark mode screenshot of stripe.com on an iPhone" into a capture configuration. |

### Errors and retries

- API errors become n8n errors with the Pixelhook code and message, for example `VALIDATION_ERROR: ...` or `NOT_FOUND: ...`, and the HTTP status.
- On HTTP 429 (`RATE_LIMITED`, `QUEUE_FULL`, `PROXY_RATE_LIMITED`), the node waits for `Retry-After` and tries again, up to two times, if the wait is 30 seconds or less. It does this only for reads and for job submissions, which always carry an `Idempotency-Key`. Otherwise the error tells you how long to wait.
- For other temporary failures, use the node's **Retry On Fail** setting.

## Trigger setup

Pixelhook has no API to subscribe to webhooks. You give the webhook URL to each job yourself. The trigger does not register or remove anything at Pixelhook.

1. Add a **Pixelhook Trigger** node to a workflow.
2. Enter a **Webhook Secret**. Use a long random string.
3. Optional: choose the **Events** that start the workflow. Leave it empty to accept all events: `capture.completed`, `capture.failed`, `audit.completed`, `audit.failed`, `comparison.completed`, `comparison.failed` and `batch.completed`.
4. Copy the webhook URL from the node. Use the **Production URL** for an active workflow and the **Test URL** while you test in the editor.
5. On each Pixelhook job, send that URL as `webhookUrl` and the same secret as `webhookSecret`. With the Pixelhook node, put both in **Additional Options (JSON)**:

   ```json
   { "webhookUrl": "https://n8n.example.com/webhook/<id>/webhook", "webhookSecret": "<your secret>" }
   ```

   Turn off **Wait for Completion** when the trigger handles the result.

6. Activate the workflow.

The trigger checks every delivery:

- `X-Pixelhook-Signature-V2: sha256=<hex>` must be the HMAC-SHA256 of `"<X-Pixelhook-Timestamp>.<raw body>"`, keyed with your secret.
- `X-Pixelhook-Timestamp` must be within 300 seconds of the current time. You can change this in **Options** > **Timestamp Tolerance (Seconds)**.

A delivery that fails a check gets HTTP 401 and does not start the workflow. A delivery for an event that you did not choose gets HTTP 200 and does not start the workflow. A valid delivery starts the workflow with the parsed JSON body. Binary outputs in the body are objects `{ mime, base64, bytes }`. Capture events also carry `diagnostics`. A `batch.completed` body has `data.status`: `failed` when every page failed, otherwise `completed`.

## Compatibility

Built and tested with `n8n-workflow` 3.6 and `@n8n/node-cli` 1.6. The package has no runtime dependencies.

## Development

Requirements: Node.js 22 or later and npm.

```bash
npm ci
npm run build   # compile to dist/ with n8n-node build
npm run lint    # n8n's community node lint rules (strict mode)
npm test        # unit tests with vitest
npm run dev     # start n8n in Docker with this package loaded (needs Docker or Podman)
```

The tests use a fake n8n context. They do not call the Pixelhook API.

Project layout:

```
credentials/PixelhookApi.credentials.ts
nodes/Pixelhook/Pixelhook.node.ts           node description and execute loop
nodes/Pixelhook/actions.ts                  one handler per resource and operation
nodes/Pixelhook/GenericFunctions.ts         requests, error mapping, polling
nodes/Pixelhook/descriptions/               node parameters
nodes/PixelhookTrigger/                     trigger node and signature check
icons/                                      the Pixelhook logo (same file for light and dark mode)
test/                                       vitest tests
```

## Publishing to npm

Since May 1, 2026, n8n accepts only community nodes that are published from GitHub Actions with npm provenance. Do not publish from your computer. (`npm publish` is blocked locally by the `prepublishOnly` script.)

### One-time setup

1. Add the workflow below to the repository as `.github/workflows/publish-n8n.yml`.
2. Publish the first version. npm needs the package to exist before you can add a trusted publisher. Either publish 0.1.0 once with a short-lived granular npm token (save it as the `NPM_TOKEN` repository secret, run the workflow, then delete the secret), or ask npm support.
3. On npmjs.com, open `n8n-nodes-pixelhook` > **Settings** > **Trusted Publisher**. Select **GitHub Actions** and enter: organization `stitchd-inc`, repository `pixelhook-sdks`, workflow `publish-n8n.yml`, environment `npm`. Save.

```yaml
name: Publish n8n node

on:
  push:
    tags: ["n8n-v*"]

permissions:
  contents: read

jobs:
  publish:
    runs-on: ubuntu-latest
    environment: npm
    permissions:
      contents: read
      id-token: write # npm provenance and trusted publishing
    defaults:
      run:
        working-directory: integrations/n8n
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: "24"
          registry-url: "https://registry.npmjs.org"
          cache: npm
          cache-dependency-path: integrations/n8n/package-lock.json
      # Trusted publishing needs npm 11.5.1 or later.
      - run: npm install -g --ignore-scripts npm@11.21.3
      - name: Check tag matches package.json
        run: |
          version=$(node -p "require('./package.json').version")
          [ "${GITHUB_REF#refs/tags/n8n-v}" = "$version" ] || { echo "::error::Tag does not match $version"; exit 1; }
      - run: npm ci
      - run: npm test
      # In GitHub Actions, `n8n-node release` runs lint and build, then `npm publish` with provenance.
      - run: npm run release
        env:
          # Only for the first publish (see step 2 above). Leave the secret unset afterwards.
          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}
```

The action versions are the ones pinned in `publish-sdks.yml`. Unlike that workflow, this one installs dependencies in the job that holds the publishing credential, because `n8n-node release` builds and publishes in one step. If you want the same split as `publish-sdks.yml`, build and `npm pack` in one job and run `npm publish <tarball> --provenance` in another, with `RELEASE_MODE=true` set so the `prepublishOnly` guard passes.

### Release a version

1. Set the new version in `package.json` and `package-lock.json` (`npm version <x.y.z> --no-git-tag-version`).
2. Set `PACKAGE_VERSION` in `nodes/Pixelhook/GenericFunctions.ts` to the same version. A test fails if they differ.
3. Add a section to `CHANGELOG.md`.
4. Run `npm run build && npm run lint && npm test`.
5. Merge to `main`, then push a tag: `git tag n8n-v0.2.0 && git push origin n8n-v0.2.0`.

Do not use `npm run release` on your computer in this repository. It expects the package at the repository root and creates tags without the `n8n-v` prefix.

## Submitting for n8n verification

Verified nodes can be installed from the nodes panel and are available on n8n Cloud. Before you submit, check that:

- the package name starts with `n8n-nodes-` and has the keyword `n8n-community-node-package`;
- `npm run lint` passes with no errors or warnings (it uses n8n's strict rules, so `eslint.config.mjs` must stay the default);
- the package has no `dependencies` (only `devDependencies` and the `n8n-workflow` peer dependency);
- the version was published from GitHub Actions with provenance (npm shows a "Provenance" badge on the version page);
- this README explains the credentials and every operation.

Then:

1. Sign in to the [n8n Creator Portal](https://creators.n8n.io/) with an n8n account.
2. Submit `n8n-nodes-pixelhook`.
3. n8n runs automated checks and then a manual review. Fix any issues they report, publish a new version, and resubmit.

Read n8n's [verification guidelines](https://docs.n8n.io/integrations/creating-nodes/deploy/submit-community-nodes/) for the current rules.

## Resources

- [Pixelhook](https://pixelhook.dev)
- [Pixelhook JavaScript SDK](https://github.com/stitchd-inc/pixelhook-sdks/tree/main/sdks/javascript)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)

## License

[MIT](LICENSE)

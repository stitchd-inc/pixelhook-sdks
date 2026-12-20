# Pixelhook GitHub Action

Capture your website in CI with [Pixelhook](https://pixelhook.dev). The action can:

- take screenshots, PDFs, videos, Markdown and other formats of one or more pages, on several devices;
- run a saved Capture Flow;
- audit a page and fail the job when a score is too low;
- compare a page across 2 to 4 devices.

The action saves the files in a folder and uploads the folder as a workflow artifact. It also writes a results table to the job summary. If you turn on the pull request comment, it posts the same table on the pull request.

## Before you start

1. Create an API key in the Pixelhook dashboard.
2. In your repository, go to **Settings > Secrets and variables > Actions** and add the key as a secret named `PIXELHOOK_API_KEY`.
3. Always pass the key as `${{ secrets.PIXELHOOK_API_KEY }}`. Never write the key in the workflow file. The action masks the key in the logs.

Captures use Pixelhook credits. Artifacts use GitHub storage.

## Examples

### Screenshots of each successful deployment

When the event is `deployment_status`, the action captures the deployment URL (`environment_url`, or `target_url` if there is no `environment_url`). You do not need to set `urls`.

```yaml
name: Deployment screenshots
on:
  deployment_status:

permissions:
  contents: read

jobs:
  screenshots:
    if: github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    steps:
      - uses: stitchd-inc/pixelhook-sdks/integrations/github-action@v1
        with:
          api-key: ${{ secrets.PIXELHOOK_API_KEY }}
          device-profiles: |
            desktop
            iphone_15_pro
          formats: png,pdf
```

### Screenshots on pull requests, with a comment

The action posts one comment on the pull request and updates the same comment on each new push. The comment has a table of the pages, devices, status and credits, with links to the workflow run and the artifact. It does not include images.

```yaml
name: Preview screenshots
on:
  pull_request:
    types: [opened, synchronize, reopened]

permissions:
  contents: read
  pull-requests: write

jobs:
  screenshots:
    # Pull requests from forks get no secrets and a read-only token.
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    steps:
      - uses: stitchd-inc/pixelhook-sdks/integrations/github-action@v1
        with:
          api-key: ${{ secrets.PIXELHOOK_API_KEY }}
          urls: |
            https://staging.example.com/
            https://staging.example.com/pricing
          device-profiles: desktop, pixel_8
          comment-on-pr: true
          fail-on-error: false
```

Do not change the trigger to `pull_request_target`. With that trigger, workflows from forks can get your secrets.

### A Capture Flow on a schedule

```yaml
name: Nightly checkout flow
on:
  schedule:
    - cron: "17 3 * * *"
  workflow_dispatch:

permissions:
  contents: read

jobs:
  flow:
    runs-on: ubuntu-latest
    steps:
      - id: flow
        uses: stitchd-inc/pixelhook-sdks/integrations/github-action@v1
        with:
          api-key: ${{ secrets.PIXELHOOK_API_KEY }}
          mode: flow
          flow-id: flow_123
          timeout-seconds: 900
          artifact-name: checkout-flow
      - run: echo "Run ${{ steps.flow.outputs.run-id }} finished with status ${{ steps.flow.outputs.run-status }}"
```

The step fails when the run does not complete. The artifact has the run's files and `flow-run-<run id>.json`.

### Audit gate with min-score

```yaml
- uses: stitchd-inc/pixelhook-sdks/integrations/github-action@v1
  with:
    api-key: ${{ secrets.PIXELHOOK_API_KEY }}
    mode: audit
    url: https://staging.example.com/
    min-score: overall=80, accessibility=90, security=70
```

`min-score` has two forms:

- One number, for example `80`: the overall score and each category score must be 80 or more.
- `category=number` pairs: only the scores that you name must reach their number. The categories are `overall`, `performance`, `accessibility`, `seo` and `security`.

Scores go from 0 to 100. The overall score is the rounded mean of the four category scores, which is how Pixelhook calculates it. If a score that you set is missing from the report, the step fails. If a score is too low, the step always fails, also with `fail-on-error: false`. The scores are in the job summary and in the `audit-scores` output. The full report is saved as `<host>-<path>-audit.json`.

### Compare devices

```yaml
- uses: stitchd-inc/pixelhook-sdks/integrations/github-action@v1
  with:
    api-key: ${{ secrets.PIXELHOOK_API_KEY }}
    mode: compare
    url: https://www.example.com/
    profiles: desktop, ipad_pro, iphone_15_pro
```

The action saves one image for each device and `<host>-<path>-comparison.json` (the comparison without the images). The job summary shows the content parity and the latency difference for each device.

### Use the outputs

```yaml
- id: shots
  uses: stitchd-inc/pixelhook-sdks/integrations/github-action@v1
  with:
    api-key: ${{ secrets.PIXELHOOK_API_KEY }}
    urls: https://www.example.com/
    upload-artifact: false
- run: |
    echo "Credits: ${{ steps.shots.outputs.credits-charged }}"
    echo '${{ steps.shots.outputs.results }}' | jq -r '.[] | "\(.url) \(.device) \(.status)"'
    ls "${{ steps.shots.outputs.output-dir }}"
```

## Inputs

| Input | Default | Description |
| --- | --- | --- |
| `api-key` | (required) | Pixelhook API key. Pass `${{ secrets.PIXELHOOK_API_KEY }}`. |
| `base-url` | `https://pixelhook.dev` | Pixelhook API base URL. |
| `mode` | `capture` | `capture`, `flow`, `audit` or `compare`. |
| `urls` | | Capture mode. Pages to capture, separated by newlines or commas. On `deployment_status`, the deployment URL is used when this is empty. |
| `formats` | `png` | Capture mode. `png`, `jpeg`, `avif`, `webp`, `tiff`, `gif`, `pdf`, `video`, `html`, `mhtml`, `markdown`, `text`, `metadata`, `elements`, `json`, `audit`. At most one image format. |
| `device-profiles` | `desktop` | Capture mode. `desktop`, `desktop_1440p`, `desktop_4k`, `laptop`, `ipad_pro`, `iphone_15_pro`, `pixel_8`. The action makes one capture for each URL and each device. |
| `full-page` | `true` | Capture mode. Capture the full scrollable page. |
| `wait-for-selector` | | Capture mode. CSS selector to wait for before the capture. |
| `capture-options` | | Capture mode. JSON object of other [capture options](https://pixelhook.dev/docs), added to each request, for example `{"blockAdsAndBanners":true,"failOn5xx":true}`. Its values win over `full-page`, `wait-for-selector` and `preset`. It cannot set `url`, `html`, `formats`, `deviceProfile`, `webhookUrl` or `byosUploadUrl`. |
| `preset` | | Capture mode. Capture preset id or name. The other inputs win over the preset. |
| `flow-id` | | Flow mode. The Capture Flow to run. |
| `url` | | Audit and compare modes. The page. On `deployment_status`, the deployment URL is used when this is empty. |
| `min-score` | | Audit mode. See [Audit gate with min-score](#audit-gate-with-min-score). |
| `profiles` | `desktop,iphone_15_pro` | Compare mode. 2 to 4 device profiles. |
| `output-dir` | `pixelhook-captures` | Folder for the files. |
| `upload-artifact` | `true` | Upload `output-dir` as a workflow artifact. |
| `artifact-name` | `pixelhook-captures` | Artifact name. In a matrix, give each job its own name. Also identifies the pull request comment, so two jobs with different names post two comments. |
| `fail-on-error` | `true` | `true`: the step fails when a Pixelhook job fails, and no new captures start after the first failure. `false`: the action reports failures as warnings and runs all captures. |
| `timeout-seconds` | `300` | How long to wait for each capture, flow run, audit or comparison. |
| `comment-on-pr` | `false` | On `pull_request` events, post or update one comment. Needs `permissions: pull-requests: write`. If the comment cannot be written, the action logs a warning and does not fail. |
| `github-token` | `${{ github.token }}` | Token for the comment. |

## Outputs

| Output | Description |
| --- | --- |
| `capture-ids` | JSON array of the capture ids (or the run, audit or comparison id). |
| `results` | JSON array of `{url, device, id, status, files, creditsCharged, errorCode}`. `status` is `completed`, `failed`, `blocked`, `error` (the request failed) or `skipped` (not started after an earlier failure). `errorCode` is `null` on success. |
| `output-dir` | The folder with the files. |
| `credits-charged` | Total credits charged. |
| `run-id` | Flow mode. The flow run id. |
| `run-status` | Flow mode. The run status: `completed`, `failed`, `blocked`, or `error` if the run did not start. |
| `audit-scores` | Audit mode. JSON object of the scores, with `overall`. |

## Files

Each file is named `<host>-<path>-<device>.<extension>`, for example `example.com-pricing-iphone_15_pro.png`. The home page is `home`. If two captures get the same name, the action adds `-2`, `-3` and so on.

| Format | File |
| --- | --- |
| `png`, `jpeg`, `avif`, `webp`, `tiff`, `gif` | `.png`, `.jpg`, `.avif`, `.webp`, `.tiff`, `.gif` |
| `pdf`, `video`, `html`, `mhtml` | `.pdf`, `.mp4`, `.html`, `.mhtml` |
| `markdown`, `text` | `.md`, `.txt` |
| `metadata`, `elements`, `json`, `audit` | `.metadata.json`, `.elements.json`, `.data.json`, `.audit.json` |

The action runs at most 3 captures at a time. The Pixelhook API also limits how many jobs run at once for your plan, and the SDK retries `QUEUE_FULL` responses.

## Security

- The action does not need `actions/checkout`. Do not run code from the pull request in the same job as the API key.
- Use `pull_request`, not `pull_request_target`.
- Pin the action to a full commit SHA if your policy requires it, for example `uses: stitchd-inc/pixelhook-sdks/integrations/github-action@<commit sha> # v1.0.0`.
- URLs with a user name or password are refused. To capture a page behind HTTP Basic auth, put `httpAuth` in `capture-options` and read the password from a secret.

## Development

```bash
npm ci
npm run typecheck
npm test
npm run build       # writes dist/index.js
npm run check-dist  # fails if dist/index.js is not the output of the current source
```

`dist/index.js` is committed, because GitHub runs it directly. Run `npm run build` and commit `dist/` with each source change. A CI job can run `npm ci && npm run check-dist` to check this.

The code is in `src/`: `inputs.ts` reads and checks the inputs, `modes.ts` runs the four modes, `files.ts` names and saves the files, `report.ts` makes the summary and the comment, and `run.ts` connects them. The action uses the official [`@pixelhook/sdk`](https://www.npmjs.com/package/@pixelhook/sdk).

## Releases

Users refer to the action by a tag, for example `@v1`. Each release has an exact tag (`v1.0.0`) and a major tag (`v1`) that moves to the newest `v1.x.y` release.

1. Update `version` in `package.json`, run `npm run build`, and commit the source and `dist/`.
2. Make sure CI passes, including `npm run check-dist`.
3. Tag the release commit and push the tags:

   ```bash
   git tag -a v1.0.0 -m "v1.0.0"
   git tag -f -a v1 -m "v1"
   git push origin v1.0.0
   git push -f origin v1
   ```

4. Make a GitHub release from `v1.0.0` with the release notes.

Move `v1` only for changes that do not break existing workflows. For a breaking change (a removed input, a changed default or a changed output), release `v2.0.0` and start a `v2` tag.

While the action is in `stitchd-inc/pixelhook-sdks`, the tags belong to the whole repository, so a `v1` tag also marks the SDKs. If that is a problem, use tags with a prefix that users can still refer to, for example `github-action-v1`.

### Moving to a dedicated repository for the Marketplace

The GitHub Marketplace lists only actions that have one `action.yml` at the root of a public repository. Read GitHub's current Marketplace requirements before you publish. This folder is self-contained, so you can move it as it is:

1. Create a public repository, for example `stitchd-inc/pixelhook-action`.
2. Copy the contents of this folder to the root of the new repository: `action.yml`, `dist/`, `src/`, `test/`, `scripts/`, `package.json`, `package-lock.json`, `tsconfig.json`, `.gitignore` and `README.md`. Add a `LICENSE` file (MIT). To keep the history, use `git subtree split --prefix integrations/github-action`.
3. In the README, change `stitchd-inc/pixelhook-sdks/integrations/github-action@v1` to `stitchd-inc/pixelhook-action@v1`.
4. Tag `v1.0.0` and `v1` as above. Then make a release and select **Publish this Action to the GitHub Marketplace**. The name in `action.yml` must be unique on the Marketplace.
5. Keep the old path working for existing users for some time, and add a note to this README that points to the new repository.

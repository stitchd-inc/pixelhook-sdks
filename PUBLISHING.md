# Publishing the SDKs and integrations

The workflow `.github/workflows/publish-sdks.yml` publishes:

- the JavaScript SDK (`sdks/javascript`) to npm as `@pixelhook/sdk`;
- the Python SDK (`sdks/python`) to PyPI as `pixelhook`.

It uses trusted publishing (OIDC). The workflow stores no npm or PyPI tokens.

The tagging job is the only job with `contents: write`, and it has no publishing credential. If a tag protection rule covers these tags, allow GitHub Actions to create them.

## One-time setup

Do these steps once. The workflow cannot publish until you do them.

### npm

1. Sign in to npmjs.com as an owner of `@pixelhook/sdk`.
2. Open the package page. Go to **Settings** > **Trusted Publisher**.
3. Select **GitHub Actions**. Enter these values:
   - Organization or user: `stitchd-inc`
   - Repository: `pixelhook-sdks`
   - Workflow filename: `publish-sdks.yml`
   - Environment: `npm`
4. Save.
5. Optional: under **Publishing access**, select "Require two-factor authentication and disallow tokens". Trusted publishing continues to work.

### PyPI

1. Sign in to pypi.org as an owner of `pixelhook`.
2. Open **Your projects** > `pixelhook` > **Manage** > **Publishing**.
3. Add a GitHub trusted publisher. Enter these values:
   - Owner: `stitchd-inc`
   - Repository name: `pixelhook-sdks`
   - Workflow name: `publish-sdks.yml`
   - Environment name: `pypi`
4. Save.

### GitHub (optional)

GitHub creates the `npm` and `pypi` environments on the first run. To make each release wait for your approval, add **Required reviewers** to the environment. The setting is in **Settings** > **Environments**.

## Release a version

1. Set the new version:
   - JavaScript: `version` in `sdks/javascript/package.json` and `package-lock.json`.
   - Python: `version` in `sdks/python/pyproject.toml` and `__version__` in `sdks/python/pixelhook/__init__.py`. The two values must be the same.
2. Add a section to the package's `CHANGELOG.md`.
3. Merge the change to `main`.
4. Push a tag that has the same version:

```bash
git tag js-sdk-v3.2.0 && git push origin js-sdk-v3.2.0
```

```bash
git tag python-sdk-v3.2.0 && git push origin python-sdk-v3.2.0
```

If the tag version is not the same as the package version, the workflow stops.

You can also start the workflow manually: **Actions** > **Publish SDKs** > **Run workflow**. Select `both`, `javascript` or `python`. A manual run publishes the version that is in the files on the branch you select. After a successful publish it creates the matching tag (`js-sdk-v<version>` or `python-sdk-v<version>`) on the commit it published, unless that tag already exists, so you do not need to push the tag yourself.

If a version is already on the registry, the workflow skips that package. It does not fail. To publish new code, increase the version.

## What the workflow does

- **JavaScript:**
  1. A build job without `id-token` runs `npm ci --ignore-scripts`, `npm test` and the `prepublishOnly` checks (lint, the format check, typecheck and the build).
  2. It packs the package with `npm pack` and uploads the tarball as an artifact.
  3. A separate publish job, the only one with `id-token: write`, installs a pinned npm, downloads the tarball and runs `npm publish` on it. It does not check out the source or install dependencies.
  4. npm adds a provenance statement automatically.
- **Python:**
  1. Runs the unit tests.
  2. Builds the wheel and the source distribution.
  3. Checks them with `twine check`.
  4. Uploads them in a separate job. That job has `id-token: write` and is the only job that has it.

---

## Integrations

The workflow `.github/workflows/publish-integrations.yml` publishes the integrations with trusted publishing, in the same way as the SDKs: a build job without `id-token` tests and packs the package, and a separate job publishes it.

| Package | Folder | Registry | Tag |
| --- | --- | --- | --- |
| `n8n-nodes-pixelhook` | `integrations/n8n` | npm (with provenance, which n8n requires) | `n8n-v<version>` |
| `@pixelhook/ai-sdk` | `integrations/ai-sdk` | npm | `ai-sdk-v<version>` |
| `langchain-pixelhook` | `integrations/langchain-pixelhook` | PyPI | `langchain-pixelhook-v<version>` |
| `llama-index-readers-pixelhook` | `integrations/llama-index-readers-pixelhook` | PyPI | `llama-index-readers-pixelhook-v<version>` |

The Zapier app is not on a registry: push it with the Zapier CLI (see [`integrations/zapier/README.md`](integrations/zapier/README.md)). The GitHub Action is released from [`stitchd-inc/pixelhook-action`](https://github.com/stitchd-inc/pixelhook-action).

### One-time setup per package

**npm (`n8n-nodes-pixelhook`, `@pixelhook/ai-sdk`).** npm adds a trusted publisher only to a package that exists, so the first version needs a token:

1. Create a short-lived granular access token on npmjs.com that can publish the package (for `@pixelhook/ai-sdk`, the `@pixelhook` scope).
2. Save it as the `NPM_TOKEN` repository secret (**Settings** > **Secrets and variables** > **Actions**).
3. Push the package's tag (or run the workflow by hand) to publish the first version.
4. Delete the `NPM_TOKEN` secret and revoke the token.
5. On the package page, open **Settings** > **Trusted Publisher**, select **GitHub Actions** and enter: organization `stitchd-inc`, repository `pixelhook-sdks`, workflow filename `publish-integrations.yml`, environment `npm`. Save.

Later versions need no token.

**PyPI (`langchain-pixelhook`, `llama-index-readers-pixelhook`).** PyPI can trust a publisher before the project exists, so no token is needed:

1. Sign in to pypi.org and open **Your account** > **Publishing**.
2. Add a pending GitHub publisher: PyPI project name (for example `langchain-pixelhook`), owner `stitchd-inc`, repository `pixelhook-sdks`, workflow `publish-integrations.yml`, environment `pypi`.
3. Push the package's tag. The first upload creates the project.

### Release a version

1. Set the version:
   - n8n: `version` in `package.json` and `package-lock.json`, and `PACKAGE_VERSION` in `nodes/Pixelhook/GenericFunctions.ts` (a test fails if they differ).
   - ai-sdk: `version` in `package.json` and `package-lock.json`.
   - langchain-pixelhook: `version` in `pyproject.toml` and `__version__` in `langchain_pixelhook/__init__.py`.
   - llama-index-readers-pixelhook: `version` in `pyproject.toml`.
2. Add a section to the package's `CHANGELOG.md`.
3. Merge the change to `main`.
4. Push the tag, for example:

```bash
git tag n8n-v0.2.0 && git push origin n8n-v0.2.0
```

You can also start the workflow manually: **Actions** > **Publish integrations** > **Run workflow**, and select the package. A manual run publishes the version that is in the files on the branch you select, then creates the matching `<package>-v<version>` tag on the commit it published, unless that tag already exists. A version that is already on the registry is skipped (and not tagged).

The Python integrations depend on the `pixelhook` SDK from PyPI, and the release build tests them against it. Publish the SDK version they need first.

---

## Manual publishing (fallback)

Use these steps only if you cannot use the workflow.

### 1. Publishing `@pixelhook/sdk` to npm

#### One-time setup
1. Create or sign in to your npm account at https://www.npmjs.com.
2. Create the `@pixelhook` organization on npm (Free public org):
   - Go to **Account → Add Organization → `pixelhook` (Unlimited public packages — Free)**.
3. Authenticate locally:
   ```bash
   npm login
   npm whoami
   ```

#### Pre-flight check
Run from `sdks/javascript`:
```bash
cd sdks/javascript
npm install
npm run prepublishOnly
npm pack --dry-run
```
Confirm only `dist/index.mjs`, `dist/index.cjs`, `dist/index.d.ts`, `dist/index.d.cts`, `package.json`, `README.md`, and `LICENSE` appear in the tarball listing.

#### Publish to npm
```bash
cd sdks/javascript
npm publish --access public
```
*(Because `package.json` includes `"publishConfig": { "access": "public" }`, subsequent releases only need `npm publish`.)*

#### Verify installation
```bash
mkdir /tmp/test-pixelhook-js && cd /tmp/test-pixelhook-js
npm init -y && npm install @pixelhook/sdk
node -e 'import("@pixelhook/sdk").then(m => console.log(typeof m.PixelhookClient))'
```

#### Bumping versions for future releases
```bash
cd sdks/javascript
npm version patch   # or minor / major
npm publish
```

---

### 2. Publishing `pixelhook` to PyPI

#### One-time setup
1. Create or sign in to your PyPI account at https://pypi.org (and optionally https://test.pypi.org for dry runs).
2. Enable 2FA on PyPI and create an API token under **Account Settings → API tokens**.
3. Install build & upload tools locally:
   ```bash
   python3 -m pip install --upgrade build twine
   ```

#### Build & validate distributions
Run from `sdks/python`:
```bash
cd sdks/python
rm -rf dist/ build/ *.egg-info
python3 -m py_compile pixelhook/__init__.py
python3 -m build
python3 -m twine check dist/*
```
Confirm `twine check` prints `PASSED` for both the `.whl` and `.tar.gz` files.

#### Optional dry-run on TestPyPI
```bash
python3 -m twine upload --repository testpypi dist/*
```

#### Publish to PyPI
```bash
cd sdks/python
python3 -m twine upload dist/*
```
When prompted:
- **Username**: `__token__`
- **Password**: your `pypi-...` API token

*(Alternatively, set `TWINE_USERNAME=__token__` and `TWINE_PASSWORD=pypi-...` in your local shell — never commit tokens to git.)*

#### Verify installation
```bash
python3 -m venv /tmp/test-pixelhook-py
/tmp/test-pixelhook-py/bin/pip install pixelhook
/tmp/test-pixelhook-py/bin/python -c "from pixelhook import PixelhookClient; print(PixelhookClient)"
```

#### Bumping versions for future releases
1. Update `version` in `sdks/python/pyproject.toml` and `__version__` in `sdks/python/pixelhook/__init__.py`.
2. Re-run `rm -rf dist/ && python3 -m build && python3 -m twine upload dist/*`.

---

#### Release checklist
- [ ] Keep `@pixelhook/sdk` and `pixelhook` version numbers aligned when shipping new API methods.
- [ ] Both SDKs' render signing tests (`sdks/javascript/test/render-signing.test.ts`, `sdks/python/tests/test_render_signing.py`) reproduce the shared v2 test vector. If the canonical string changes on the server, change both SDKs in the same release.
- [ ] Verify both packages install cleanly in fresh environments (`npm install @pixelhook/sdk` and `pip install pixelhook`).

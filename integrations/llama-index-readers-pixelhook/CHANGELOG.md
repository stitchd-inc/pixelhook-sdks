# Changelog

## 0.2.3 (2026-12-29)

- README: the agent example makes `<untrusted_page_content>` delimiters inside a page harmless, so
  that a page cannot end the block early. This includes delimiters written to look like the real ones:
  with spaces or invisible characters inside the tag, or with lookalike angle brackets.
- Needs `pixelhook` 3.4.0 or later (was 3.2.1): wait limits include the retries of a poll, and an
  invalid API key is not shown in an error message.

## 0.2.2 (2026-12-21)

- README: the example API key starts with `pl_live_`, like real Pixelhook keys (it showed `ph_live_`).

## 0.2.1 (2026-12-21)

- Needs `pixelhook` 3.2.1 or later. 3.2.1 changes only documentation.

## 0.2.0 (2026-12-21)

- Needs `pixelhook` 3.2.0 or later, for the new capture options.
- `capture_options` takes the SDK's new options: `stealth` (`"off"`, `"auto"`, `"always"`; paid
  plans) and the managed residential proxy (`proxy_mode="always"`, `proxy_country`; Pro plan and
  up).
- Documents have `metadata["diagnostics_summary"]` when the capture has something to report: one
  line about what stealth and the managed proxy did, or that the final page was a bot challenge.

## 0.1.0 (2026-12-20, not published)

First release.

- `PixelhookWebReader`: a LlamaIndex reader (`BasePydanticReader`, `is_remote = True`). It makes
  one `Document` per URL with the page's Markdown (or text) and metadata (`source`, `title`,
  `capture_id`, `target_url`, `http_status`, `credits_charged`). `continue_on_failure` skips
  failed URLs.

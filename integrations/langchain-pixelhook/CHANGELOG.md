# Changelog

## 0.3.0 (2026-12-29)

- `PixelhookScreenshotTool` uses `device_profile` and `full_page` from `capture_options` when the model
  does not choose them. It always sent `desktop` and `False`.
- The tools give the model the page title, the final URL and the error message of a failed capture
  in `<untrusted_page_content>` delimiters, like the Markdown. If your code parses the JSON text of
  `PixelhookScreenshotTool`, read `title` and `final_url` from `ToolMessage.artifact` instead.
- `PixelhookExtractMarkdownTool` starts with the URL that you asked for. If the page redirected,
  the final URL comes after the Markdown.
- Opening delimiters inside a page are made harmless too, and delimiters written to look like the
  real ones: in any letter case, with spaces, line breaks or invisible characters inside the tag, or
  with lookalike angle brackets.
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
- `PixelhookLoader` documents have `metadata["diagnostics_summary"]` when the capture has something
  to report: one line about what stealth and the managed proxy did, or that the final page was a
  bot challenge.
- `PixelhookExtractMarkdownTool` adds a `[Capture diagnostics: ...]` line, and
  `PixelhookScreenshotTool` a `diagnostics_summary` field, when there is a summary.

## 0.1.0 (2026-12-20, not published)

First release.

- `PixelhookLoader`: a LangChain document loader. It makes one `Document` per URL with the page's
  Markdown (or text) and metadata (`source`, `title`, `capture_id`, `target_url`, `http_status`,
  `credits_charged`). `continue_on_failure` skips failed URLs.
- `PixelhookExtractMarkdownTool`: reads a page as Markdown in `<untrusted_page_content>`
  delimiters, cut to `max_chars`.
- `PixelhookScreenshotTool`: takes a screenshot and returns the capture id, the title and the
  artifact path. `include_image=True` puts the image in the tool message artifact.

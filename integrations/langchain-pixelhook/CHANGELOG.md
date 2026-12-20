# Changelog

## 0.1.0

First release.

- `PixelhookLoader`: a LangChain document loader. It makes one `Document` per URL with the page's
  Markdown (or text) and metadata (`source`, `title`, `capture_id`, `target_url`, `http_status`,
  `credits_charged`). `continue_on_failure` skips failed URLs.
- `PixelhookExtractMarkdownTool`: reads a page as Markdown in `<untrusted_page_content>`
  delimiters, cut to `max_chars`.
- `PixelhookScreenshotTool`: takes a screenshot and returns the capture id, the title and the
  artifact path. `include_image=True` puts the image in the tool message artifact.

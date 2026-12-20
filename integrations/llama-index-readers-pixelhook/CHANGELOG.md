# Changelog

## 0.1.0

First release.

- `PixelhookWebReader`: a LlamaIndex reader (`BasePydanticReader`, `is_remote = True`). It makes
  one `Document` per URL with the page's Markdown (or text) and metadata (`source`, `title`,
  `capture_id`, `target_url`, `http_status`, `credits_charged`). `continue_on_failure` skips
  failed URLs.

# Changelog

## 0.1.0

First release.

- `pixelhookTools()` returns three AI SDK 7 tools with zod input schemas:
  - `extractMarkdown`: reads a page as Markdown in `<untrusted_page_content>` delimiters, cut to
    `maxChars`.
  - `captureScreenshot`: takes a screenshot (`deviceProfile`, `fullPage`) and returns the capture
    id, title, final URL and artifact path. `includeScreenshotImage: true` sends the image to the
    model with `toModelOutput`.
  - `capturePdf`: saves a page as PDF and returns the capture id and artifact path.

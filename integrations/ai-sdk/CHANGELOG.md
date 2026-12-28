# Changelog

## 0.3.0

- The model gets the page title, the final URL and the error message of a failed capture in
  `<untrusted_page_content>` delimiters, like the Markdown. The tool output that your code reads
  has the same shape and values as before. The message of the `PixelhookError` that a tool throws
  now has the delimiters.
- `wrapUntrusted()` also makes opening delimiters harmless, and closing delimiters in other letter
  cases or with spaces.

## 0.2.2

- README: the example API key starts with `pl_live_`, like real Pixelhook keys (it showed `ph_live_`).

## 0.2.1

- Needs `@pixelhook/sdk` 3.2.1 or later (was `^3.1.1`). 3.2.1 changes only documentation.

## 0.2.0

- The tool outputs have `diagnosticsSummary` when the capture has something to report: one line
  about what stealth and the managed proxy did, or that the final page was a bot challenge, for
  example `stealth (auto): used, challenge cleared; proxy (de): 1.2 MB`.
- README: `captureOptions` takes the new capture options `stealth` (`off`, `auto`, `always`; paid
  plans) and the managed residential proxy (`proxyMode: "always"`, `proxyCountry`; Pro plan and
  up). They are typed in `@pixelhook/sdk` 3.2.0 and later.

## 0.1.0

First release.

- `pixelhookTools()` returns three AI SDK 7 tools with zod input schemas:
  - `extractMarkdown`: reads a page as Markdown in `<untrusted_page_content>` delimiters, cut to
    `maxChars`.
  - `captureScreenshot`: takes a screenshot (`deviceProfile`, `fullPage`) and returns the capture
    id, title, final URL and artifact path. `includeScreenshotImage: true` sends the image to the
    model with `toModelOutput`.
  - `capturePdf`: saves a page as PDF and returns the capture id and artifact path.

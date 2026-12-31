# Changelog

The date is the day the version was set in this repository.

## 2.0.0 (2026-12-31)

- **Breaking:** the **Compare Viewports** action is gone, because Pixelhook's API no longer has
  comparisons. To see a page on several devices, use one Capture Website step per device.
- New format Audit in Capture Website (1 extra credit): performance, accessibility, SEO and security
  scores with findings.
- Capture Website and Find Capture return the results of the Audit, Accessibility, Metadata, Elements
  and JSON formats. Before, only Markdown and text reached the Zap.

## 1.2.1 (2026-12-29)

- A plan limit, a workspace policy or a missing key permission (403) no longer marks the connection as
  broken. Only a rejected, revoked or expired key does.
- New Completed Capture reads all captures of the last hour, at most 500. It read only the newest 50.
- Idempotency values that contain spaces are hashed, like other values that a header can't carry.

## 1.2.0 (2026-12-28)

- A failed status check no longer fails the step, so Zapier does not start a second paid job.
- Capture Website: with a preset, fields that still have their starting value are left out. The new
  Override Preset field forces them.
- New Completed Capture: `hasArtifact` is correct, and fields that a capture list never fills are gone.
- Idempotency keys with non-ASCII characters or more than 255 characters are hashed, so that different
  values never share a job.
- New format Accessibility (added 2026-12-27).

## 1.1.1 (2026-12-21)

- Find Capture has a dropdown of captures.
- The Base URL field is gone: the app always calls `https://pixelhook.dev`.
- Blank fields are treated as not set, and a blank flow or capture ID is refused.

## 1.1.0 (2026-12-21)

- Capture Website: Stealth, Proxy Mode and Proxy Country.
- Capture outputs have `diagnosticsSummary`.

## 1.0.0 (2026-12-20)

First version.

- Actions: Capture Website, Extract Markdown, Run Flow and Compare Viewports. Search: Find Capture.
- Triggers: New Completed Capture, New Flow Run and New Flow Alert.

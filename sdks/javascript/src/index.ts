/**
 * Every capture format. Several formats can be requested in one capture (one page load).
 * Request at most one image format per capture: the API refuses two or more with 400
 * `VALIDATION_ERROR`. `mhtml` is an MHTML web archive
 * (`multipart/related`), downloaded with `downloadArtifact(id, "mhtml")`. `accessibility` checks the
 * rendered page against WCAG 2.2 A and AA (+1 credit, see {@link AccessibilityResult}).
 */
export const CAPTURE_FORMATS = [
  "png",
  "jpeg",
  "avif",
  "webp",
  "tiff",
  "gif",
  "pdf",
  "video",
  "html",
  "mhtml",
  "markdown",
  "text",
  "metadata",
  "elements",
  "json",
  "audit",
  "accessibility",
] as const;

export type CaptureFormat = (typeof CAPTURE_FORMATS)[number];

/** Resource types `blockResources` accepts (Chromium / Playwright resource type names). */
export const BLOCKABLE_RESOURCE_TYPES = [
  "image",
  "media",
  "font",
  "stylesheet",
  "script",
  "xhr",
  "fetch",
  "websocket",
  "eventsource",
  "manifest",
  "texttrack",
  "other",
] as const;

export type BlockableResourceType = (typeof BLOCKABLE_RESOURCE_TYPES)[number];

/** Stored binary artifacts that `downloadArtifact(id, kind)` can fetch besides the image. */
export type ArtifactKind = "video" | "pdf" | "html" | "mhtml";

/**
 * Error codes a capture can fail with (`CaptureRecord.errorCode`, `CaptureResult.errorCode`, and
 * `PixelhookError.code` from `capture()` / `waitForCapture()`). Failed captures are charged 0
 * credits. The list is not exhaustive: other codes (for example `NAVIGATION_FAILED` or
 * `TIMEOUT`) can appear.
 *
 * - `TARGET_HTTP_ERROR`: `failOn4xx` / `failOn5xx` matched (the message includes the status).
 * - `SELECTOR_MISSING` / `SELECTOR_PRESENT`: `failIfSelectorMissing` / `failIfSelectorPresent`.
 * - `CONTENT_MATCHED` / `CONTENT_MISSING`: `failIfContentContains` / `failIfContentMissing`.
 * - `REQUEST_FAILED`: a request matching `failIfRequestFailed` failed.
 * - `WAIT_FOR_SELECTOR_TIMEOUT`, `WAIT_FOR_SELECTOR_HIDDEN_TIMEOUT`, `WAIT_FOR_FUNCTION_TIMEOUT`,
 *   `CLICK_SELECTOR_NOT_FOUND`, `HOVER_SELECTOR_NOT_FOUND`: a wait or click failed. With
 *   `bestAttempt: true` these become entries in `diagnostics.warnings` instead.
 * - `PROXY_INVALID` (bad or non-public proxy server) and `PROXY_CONNECTION_FAILED` (`proxy`
 *   unreachable or refused the credentials).
 * - `PROXY_UNAVAILABLE` (the managed proxy could not serve the capture; 0 credits) and
 *   `PROXY_BUDGET_EXCEEDED` (more than 40 MB through the managed proxy), with `proxyMode: "always"`.
 */
export type CaptureErrorCode =
  | "TARGET_HTTP_ERROR"
  | "SELECTOR_MISSING"
  | "SELECTOR_PRESENT"
  | "CONTENT_MATCHED"
  | "CONTENT_MISSING"
  | "REQUEST_FAILED"
  | "WAIT_FOR_SELECTOR_TIMEOUT"
  | "WAIT_FOR_SELECTOR_HIDDEN_TIMEOUT"
  | "WAIT_FOR_FUNCTION_TIMEOUT"
  | "CLICK_SELECTOR_NOT_FOUND"
  | "HOVER_SELECTOR_NOT_FOUND"
  | "PROXY_INVALID"
  | "PROXY_CONNECTION_FAILED"
  | "PROXY_UNAVAILABLE"
  | "PROXY_BUDGET_EXCEEDED"
  | (string & {});

export interface CaptureCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: "Strict" | "Lax" | "None";
}

export interface CaptureClip {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CaptureGeolocation {
  latitude: number;
  longitude: number;
  accuracy?: number;
}

export interface PdfMargin {
  top?: string;
  right?: string;
  bottom?: string;
  left?: string;
}

/** PII redaction applied to text outputs (and masked on screenshots for `maskSelectors`). */
export interface RedactionOptions {
  emails?: boolean;
  phones?: boolean;
  creditCards?: boolean;
  /** US Social Security numbers (`123-45-6789`). */
  ssn?: boolean;
  /** API keys, bearer tokens, JWTs and similar secrets. */
  tokens?: boolean;
  /** A custom regular expression (source only, max 300 chars); matches are replaced. */
  customRegex?: string;
  /** CSS selectors whose elements are blacked out before rendering. */
  maskSelectors?: string[];
  /**
   * What happens when `customRegex` cannot be applied (invalid pattern, time limit, too much text).
   * `false` (default): the capture completes with a warning in its `diagnostics`, and the text was
   * not redacted by the pattern. `true`: the capture fails with `REDACTION_FAILED` and is not
   * charged.
   */
  failOnError?: boolean;
}

/** Redaction options supported by Signed Render URLs (encoded into the signed URL). */
export type RenderRedactionOptions = Pick<
  RedactionOptions,
  "emails" | "phones" | "creditCards" | "ssn" | "tokens"
>;

export type CaptureWaitUntil = "domcontentloaded" | "load" | "networkidle";

export type WatermarkPosition =
  "center" | "top-left" | "top-right" | "bottom-left" | "bottom-right" | "tiled";

/** Text watermark drawn on image outputs. */
export interface WatermarkOptions {
  /** 1-200 characters. */
  text: string;
  position?: WatermarkPosition;
  /** 0-1, default 0.35. */
  opacity?: number;
  /** 8-400 CSS pixels at deviceScaleFactor 1; by default it scales with the image width. */
  fontSize?: number;
  /** Hex color (`#rgb` to `#rrggbbaa`) or a CSS color name, default `#000000`. */
  color?: string;
}

/** HTTP Basic credentials, sent only to the target origin. Never stored or echoed. */
export interface HttpAuthCredentials {
  username: string;
  password: string;
}

/**
 * Your own proxy for the capture browser (`http://` or `socks5://`). The server must resolve to a
 * public IP address (otherwise the capture fails with `PROXY_INVALID`). Credentials are never stored
 * or echoed. Pixelhook does not look up where the proxy exits: set `locale`, `timezone` (and
 * optionally `geolocation`) to match it. For Pixelhook's managed proxy, use `proxyMode` instead.
 */
export interface CaptureProxy {
  server: string;
  username?: string;
  password?: string;
}

/**
 * The output-affecting capture options shared by single captures (`CaptureOptions`) and batch
 * captures (`BatchCaptureOptions`). Mirrors the API's capture option schema.
 */
export interface CaptureRenderOptions {
  formats?: CaptureFormat[];
  deviceProfile?: string;
  viewportWidth?: number;
  viewportHeight?: number;
  deviceScaleFactor?: number;
  fullPage?: boolean;
  selector?: string;
  clip?: CaptureClip;
  resizeWidth?: number;
  quality?: number;
  colorScheme?: "light" | "dark";
  locale?: string;
  timezone?: string;
  geolocation?: CaptureGeolocation;
  userAgent?: string;
  headers?: Record<string, string>;
  cookies?: CaptureCookie[];
  blockAdsAndBanners?: boolean;
  customCss?: string;
  customJs?: string;
  waitForSelector?: string;
  /** Extra fixed delay before capturing, 0-30000 ms, bounded by the capture's wall time. */
  waitMs?: number;
  /**
   * Navigation and wait timeout in ms, from 3000 up to the plan's limit (Free 20000, Starter 35000,
   * Pro 60000, Business 90000, Enterprise 120000); a larger value fails with 403
   * `PLAN_UPGRADE_REQUIRED`.
   */
  timeoutMs?: number;
  /** Map of output keys to CSS selectors; required by the `json` format. */
  extractSelectors?: Record<string, string>;
  /**
   * `json` format values: `text` (default) returns each match's text; `detailed` returns an array
   * of {@link ExtractDetailedMatch} (`{ text, html, attributes, bbox }`, max 50 per key).
   */
  extractMode?: "text" | "detailed";
  redaction?: RedactionOptions;
  zeroRetention?: boolean;
  pdfFormat?: "A4" | "Letter";
  pdfLandscape?: boolean;
  pdfPrintBackground?: boolean;
  pdfMargin?: PdfMargin;
  pdfHeaderTemplate?: string;
  pdfFooterTemplate?: string;
  /**
   * Length of the recorded video in milliseconds (800 up to the plan limit: Free 10 s, Starter 60 s,
   * Pro 120 s, Business 180 s, Enterprise 300 s). Only used with the `video` format. Videos longer
   * than 10 s add 1 credit per started 2 s.
   */
  videoDurationMs?: number;
  /** Scroll the page while recording a video. Only used with the `video` format. */
  scrollVideo?: boolean;

  // --- Failure conditions: the capture fails (0 credits) instead of returning the unwanted page ---
  /** Fail with `TARGET_HTTP_ERROR` when the main document responds 400-499. */
  failOn4xx?: boolean;
  /** Fail with `TARGET_HTTP_ERROR` when the main document responds 500-599. */
  failOn5xx?: boolean;
  /** Fail with `SELECTOR_MISSING` when no element matches this selector once the page has settled. */
  failIfSelectorMissing?: string;
  /** Fail with `SELECTOR_PRESENT` when an element matches this selector once the page has settled. */
  failIfSelectorPresent?: string;
  /** Fail with `CONTENT_MATCHED` when the visible text contains any of these strings (case-insensitive, max 20). */
  failIfContentContains?: string[];
  /** Fail with `CONTENT_MISSING` when the visible text is missing any of these strings (case-insensitive, max 20). */
  failIfContentMissing?: string[];
  /**
   * Fail with `REQUEST_FAILED` when a request whose URL matches one of these globs fails (network
   * error or HTTP >= 400). Max 20.
   */
  failIfRequestFailed?: string[];

  // --- Request blocking (the page itself is never blocked) ---
  /**
   * URL globs whose requests are aborted (max 50). `*` matches any run of characters; matched
   * against the full request URL, case-insensitive.
   */
  blockUrls?: string[];
  /** Resource types whose requests are aborted (see {@link BLOCKABLE_RESOURCE_TYPES}). */
  blockResources?: BlockableResourceType[];

  // --- Wait controls ---
  /** Page lifecycle state to wait for after navigation (default `networkidle`, bounded by the timeout). */
  waitUntil?: CaptureWaitUntil;
  /** JavaScript function body polled until it returns a truthy value (runs in the page, max 5000 chars). */
  waitForFunction?: string;
  /** Wait until no visible element matches this selector (spinners, skeletons, overlays). */
  waitForSelectorHidden?: string;
  /**
   * On a wait or click that times out, capture the page as it is instead of failing. The problem
   * is reported in `diagnostics.warnings`.
   */
  bestAttempt?: boolean;

  // --- Page state ---
  /** Emulate `prefers-reduced-motion: reduce`. */
  reducedMotion?: boolean;
  /** Stop CSS animations and transitions and pause videos before capturing. */
  disableAnimations?: boolean;
  /** Hover this element before capturing. */
  hover?: string;
  /** Click these elements, in order, before capturing (max 10). */
  click?: string[];
  /** Click common cookie-consent "accept" buttons (instead of only hiding the banner). */
  clickAccept?: boolean;
  /** Hide elements matching these selectors before capturing (max 50). */
  hideSelectors?: string[];
  /** Transparent background (PNG, WebP, AVIF, TIFF, GIF) where the page sets none. */
  omitBackground?: boolean;
  /** Accept-Language header sent to the target (default: derived from `locale`). */
  acceptLanguage?: string;
  /** HTTP Basic credentials, sent only to the target origin. Never stored. */
  httpAuth?: HttpAuthCredentials;
  /** Route the capture browser through your own proxy (http:// or socks5://; no https:// proxies; socks5 without credentials). Credentials are never stored. */
  proxy?: CaptureProxy;
  /**
   * `always`: load the page through Pixelhook's managed residential proxy (Pro plan and up;
   * `403 PLAN_UPGRADE_REQUIRED` below). It adds 5 credits for the first 5 MB through the proxy, then
   * 2 credits per further started MB, at most 75 more, by `diagnostics.network.proxyBytes`; the most
   * it can cost is reserved up front. A proxy outage fails as the free `PROXY_UNAVAILABLE`, and a
   * page over 40 MB through the proxy as `PROXY_BUDGET_EXCEEDED`. Unpaid proxy traffic is limited
   * per organization (`429 PROXY_RATE_LIMITED`). `direct` (default): load it from Pixelhook's
   * servers. Cannot be combined with `proxy`. See `capabilities().managedProxy` for availability.
   */
  proxyMode?: ProxyMode;
  /**
   * Country the managed proxy exits in (see {@link MANAGED_PROXY_COUNTRIES}; case-insensitive,
   * default `us`). Needs `proxyMode: "always"`. The capture also gets that country's locale, time
   * zone and geolocation unless you set them.
   */
  proxyCountry?: ManagedProxyCountry | (string & {});
  /**
   * Stealth mode for bot-protected sites (paid plans; `PLAN_UPGRADE_REQUIRED` on Free). `auto` acts
   * like a person while a challenge page runs (up to 15 s), then retries once in a fresh browser
   * context; `always` also pauses and moves the mouse on every page. +1 credit when stealth was used
   * (`auto`: only when a challenge was met); a capture that stays blocked is free. Never solves
   * CAPTCHAs. `diagnostics.stealth` reports what happened. Default `off`. Needs `url`: a raw
   * `html` capture that sets it is refused with `VALIDATION_ERROR`.
   */
  stealth?: StealthMode;

  // --- Full-page scrolling ---
  /** Pause after each scroll step while loading a full page (0-3000 ms, default ~140 ms, adaptive). */
  fullPageScrollDelayMs?: number;
  /** Pixels scrolled per step while loading a full page (100-5000, default 72% of the viewport height). */
  fullPageScrollStepPx?: number;
  /** Stop a full-page capture at this height in CSS pixels (320-20000, default and maximum 20000). */
  fullPageMaxHeight?: number;

  // --- Output ---
  /** Text watermark drawn on image outputs. */
  watermark?: WatermarkOptions;
}

export interface CaptureOptions extends CaptureRenderOptions {
  url?: string;
  html?: string;
  /**
   * A capture preset's id or name. The capture starts from the preset's options; options passed
   * here win. Unknown presets reject with 404 `PRESET_NOT_FOUND`.
   */
  preset?: string;
  /** Serve an identical recent capture from the response cache (seconds, 0-86400). */
  cacheTtl?: number;
  /**
   * Presigned S3 / R2 / GCS PUT URL. Optional when the project has a storage destination
   * (Project Settings): Pixelhook then signs a fresh URL for each capture and reports the object
   * in `byosDelivery.location`.
   */
  byosUploadUrl?: string;
  webhookUrl?: string;
  webhookSecret?: string;
  projectId?: string;
}

/** Batch capture: the same options as a single capture, for up to 50 URLs. */
export interface BatchCaptureOptions extends CaptureRenderOptions {
  urls: string[];
  /** A capture preset's id or name, applied to every URL; options passed here win. */
  preset?: string;
  /** Optional per-URL BYOS presigned PUT URLs (same length and order as `urls`). */
  byosUploadUrls?: string[];
  /**
   * Receives each page's full result as it finishes (`capture.completed` / `capture.failed`,
   * with `batchId`, `batchIndex` and `url`), then a `batch.completed` summary. A zero-retention
   * batch needs this or a `byosUploadUrls` entry for every URL.
   */
  webhookUrl?: string;
  webhookSecret?: string;
  projectId?: string;
}

export interface BatchCaptureResponse {
  batchId: string;
  status: "queued" | "running" | "completed" | "failed";
  total: number;
  statusUrl: string;
}

export interface SignRenderUrlOptions {
  url: string;
  format?: "png" | "jpeg" | "avif" | "pdf";
  deviceProfile?: string;
  fullPage?: boolean;
  colorScheme?: "light" | "dark";
  resizeWidth?: number;
  cacheTtl?: number;
  /**
   * How long the signed URL stays valid, in seconds (minimum 60, documented maximum 30 days =
   * 2592000). When omitted the server default applies (30 days).
   */
  expiresInSeconds?: number;
  /** PII redaction for the rendered output (requires a plan with redaction). */
  redaction?: RenderRedactionOptions;
  projectId?: string;
}

export interface SignRenderUrlResponse {
  signedUrl: string;
  relativePath: string;
  expiresAt: string;
  htmlEmbed: string;
}

/** Options of a locally signed (v2) render URL. See {@link createSignedRenderUrl}. */
export interface LocalSignedRenderUrlOptions {
  /** The page to render (`http://` or `https://`). */
  url: string;
  /** Default `png`. */
  format?: "png" | "jpeg" | "avif" | "pdf";
  /** Default `desktop`. */
  deviceProfile?: string;
  /** Default `false`. */
  fullPage?: boolean;
  /** Default `light`. */
  colorScheme?: "light" | "dark";
  /** Resize the image to this width (16-3840). */
  resizeWidth?: number;
  /** How long renders are cached, in seconds (default 86400). */
  cacheTtl?: number;
  /** PII redaction for the rendered output (requires a plan with redaction). */
  redaction?: RenderRedactionOptions;
  /** How long the URL stays valid, in seconds (default 30 days, at most 400 days). */
  expiresInSeconds?: number;
  /**
   * Absolute expiry instead of `expiresInSeconds`: a `Date` or unix seconds. Must be in the
   * future and at most 400 days ahead.
   */
  expiresAt?: Date | number;
  /** Override the current time (milliseconds since the epoch); for tests. */
  now?: number;
}

/** The project's render signing key and where the URL points. */
export interface RenderSigningCredentials {
  projectId: string;
  /** The key id (`rsk_...`), shown with the key in the dashboard. */
  keyId: string;
  /** The signing secret (`prs_...`). Keep it on your server: never ship it to browsers. */
  signingSecret: string;
  /** Default `https://pixelhook.dev`. */
  baseUrl?: string;
}

/** A project render signing key for {@link PixelhookClientConfig.renderSigningKey}. */
export interface RenderSigningKey {
  keyId: string;
  secret: string;
  /** Default project for {@link PixelhookClient.createSignedRenderUrl}. */
  projectId?: string;
}

export interface LocalSignedRenderUrl {
  /** Absolute URL, ready for `<img src>`. */
  signedUrl: string;
  /** `/api/v1/render?...` */
  relativePath: string;
  /** ISO 8601 expiry time. */
  expiresAt: string;
  /** Expiry as unix seconds (the signed `exp` parameter). */
  exp: number;
  htmlEmbed: string;
}

/** Stealth modes for `stealth` (see CaptureRenderOptions.stealth). */
export type StealthMode = "off" | "auto" | "always";

/** Managed proxy routing for `proxyMode` (see CaptureRenderOptions.proxyMode). */
export type ProxyMode = "direct" | "always";

/** Countries the managed proxy can exit in (`proxyCountry`). `capabilities().managedProxy.countries` has the live list. */
export const MANAGED_PROXY_COUNTRIES = [
  "us",
  "ca",
  "mx",
  "br",
  "ar",
  "gb",
  "ie",
  "fr",
  "de",
  "nl",
  "be",
  "ch",
  "at",
  "es",
  "pt",
  "it",
  "se",
  "no",
  "dk",
  "fi",
  "pl",
  "au",
  "nz",
  "jp",
  "kr",
  "in",
  "sg",
  "ae",
  "za",
] as const;

export type ManagedProxyCountry = (typeof MANAGED_PROXY_COUNTRIES)[number];

/** Capture option keys a flow stores in `captureOptions`, with the same meaning as on a capture. */
export type FlowCaptureOptionKey =
  | "failOn4xx"
  | "failOn5xx"
  | "failIfSelectorMissing"
  | "failIfSelectorPresent"
  | "failIfContentContains"
  | "failIfContentMissing"
  | "failIfRequestFailed"
  | "blockUrls"
  | "blockResources"
  | "waitUntil"
  | "waitForSelector"
  | "waitForSelectorHidden"
  | "waitForFunction"
  | "waitMs"
  | "bestAttempt"
  | "reducedMotion"
  | "disableAnimations"
  | "hover"
  | "click"
  | "clickAccept"
  | "hideSelectors"
  | "omitBackground"
  | "acceptLanguage"
  | "locale"
  | "timezone"
  | "geolocation"
  | "stealth"
  | "fullPageScrollDelayMs"
  | "fullPageScrollStepPx"
  | "fullPageMaxHeight"
  | "watermark"
  | "proxyMode"
  | "proxyCountry";

/**
 * Advanced capture options applied to every page a flow captures (`captureOptions` on
 * {@link CreateFlowOptions}). Every option may be `null` to clear it. Flows are stored, so they
 * take no `httpAuth` or `proxy`; the managed proxy (`proxyMode`, `proxyCountry`) is allowed (Pro plan
 * and up, not on `audit` or `comparison` flows), and each page pays its own proxy credits. `locale`,
 * `timezone` and `geolocation` replace the managed proxy country's defaults.
 */
export type FlowCaptureOptions = {
  [K in FlowCaptureOptionKey]?: CaptureRenderOptions[K] | null;
} & {
  /**
   * What the whole flow is for, in plain language (at most 500 characters). Self-healing reads it when
   * a step's selector stops matching.
   */
  goal?: string | null;
  zeroRetention?: boolean;
  redaction?: RedactionOptions | null;
  resizeWidth?: number | null;
  headers?: Record<string, string> | null;
  customCss?: string | null;
  customJs?: string | null;
  /**
   * Length of each page's `video` (default 3500 ms, plan limits as for captures). Single page and
   * crawl flows only: interactive flows refuse it with `400 VALIDATION_ERROR`, because their video
   * records the whole run and is billed by the length it recorded. Set it to `null` when moving a
   * flow to interactive.
   */
  videoDurationMs?: number | null;
  /** Scroll the page while recording `video`. Not accepted on interactive flows (see `videoDurationMs`). */
  scrollVideo?: boolean | null;
};

export interface CreateFlowOptions {
  name: string;
  mode: "single_page" | "interactive" | "crawl" | "audit" | "comparison";
  startUrl: string;
  formats?: CaptureFormat[];
  /** Device profile for single-device flows (default `desktop`). */
  deviceProfile?: string;
  deviceProfiles?: string[];
  /** Device profiles compared by `comparison` flows. */
  compareProfiles?: string[];
  schedule?: "manual" | "hourly" | "daily" | "weekly" | "custom";
  /** Minutes between runs, required for `schedule: "custom"` (plan minimums apply). */
  scheduleIntervalMinutes?: number | null;
  /**
   * `daily` / `weekly` only: the local time the flow runs at (`HH:MM`, 24-hour), in
   * `scheduleTimezone`. Both or neither. Omit or send `null` to run every 24 h / 7 days from the
   * first run instead.
   */
  scheduleTimeOfDay?: string | null;
  /** IANA time zone (e.g. `America/New_York`) for `scheduleTimeOfDay`. Required with it. */
  scheduleTimezone?: string | null;
  fullPage?: boolean;
  colorScheme?: "light" | "dark";
  crawlMaxPages?: number;
  crawlPathPrefix?: string | null;
  /**
   * Alert rules checked on every run (at most 10). On `updateFlow` the array replaces the flow's
   * rules: send a rule's existing `id` to keep its baseline.
   */
  alertRules?: FlowAlertRule[];
  /** Recipients of the flow's alert emails (verified members of the organization only). */
  alertEmails?: string[];
  /**
   * Project alert routes (Slack channel, Linear team, webhook) that receive the flow's alerts, by
   * route id (see {@link PixelhookClient.listAlertRoutes}). Opt-in: only listed routes get alerts; `[]`
   * (default) sends to none. Alerts can go to `alertEmails`, alert routes or both.
   */
  alertRouteIds?: string[];
  steps?: FlowStep[];
  projectId?: string;
  zeroRetention?: boolean;
  redaction?: RedactionOptions | null;
  resizeWidth?: number | null;
  headers?: Record<string, string> | null;
  customCss?: string | null;
  customJs?: string | null;
  /**
   * More capture options for every page: waits, failure conditions, request blocking, page
   * cleanup, full-page controls, watermark, locale / time zone / geolocation, stealth, the managed
   * proxy and video length. On `updateFlow` the object is merged into the stored options, and
   * `null` clears them all.
   */
  captureOptions?: FlowCaptureOptions | null;
}

/** `updateFlow` fields: any flow field, plus `enabled`. */
export type UpdateFlowOptions = Partial<Omit<CreateFlowOptions, "projectId">> & {
  /** `false` pauses the flow and `true` resumes it, like {@link PixelhookClient.pauseFlow} / `resumeFlow`. */
  enabled?: boolean;
};

export type FlowAlertRuleType =
  "downtime" | "content_change" | "visual_change" | "selector_text" | "score_drop";

/**
 * An alert rule on a Capture Flow. The flow captures once per run and every rule is checked
 * against that run.
 */
export type FlowAlertRule =
  | { id?: string; type: "downtime"; enabled?: boolean }
  | { id?: string; type: "content_change"; enabled?: boolean }
  /** At least `thresholdPct` % of pixels (default 1) differ from the previous run. Needs an image format. */
  | { id?: string; type: "visual_change"; enabled?: boolean; thresholdPct?: number }
  /** Text of the elements matching `selector` changes, contains / does not contain `value`, or is missing. */
  | {
      id?: string;
      type: "selector_text";
      enabled?: boolean;
      selector: string;
      match?: "changed" | "contains" | "not_contains" | "missing";
      value?: string;
    }
  /** The audit score drops by at least `dropPoints` (default 10) since the previous run. */
  | {
      id?: string;
      type: "score_drop";
      enabled?: boolean;
      category?: "overall" | "performance" | "accessibility" | "seo" | "security";
      dropPoints?: number;
    };

/** One alert raised by a flow's rule (`GET /api/v1/flows/:flowId/alerts`). */
export interface FlowAlert {
  id: string;
  flowId: string;
  runId: string | null;
  ruleId: string;
  ruleType: FlowAlertRuleType;
  status: "triggered" | "recovered";
  summary: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export type FlowStepType =
  | "instruction"
  | "click"
  | "fill"
  | "hover"
  | "wait_selector"
  | "wait_ms"
  | "scroll"
  | "press"
  | "hide"
  | "capture";

/** One step of an interactive Capture Flow. */
export interface FlowStep {
  type: FlowStepType;
  instruction?: string;
  selector?: string;
  value?: string;
  ms?: number;
  label?: string;
  /** What the step is for, in plain language. Self-healing reads it when the selector stops matching. */
  intent?: string;
  /** Where the clicked link went when recorded; found again by this address when the selector stops matching. */
  href?: string;
  /** The tab the step happens in, 0-9: 0 (default) is the first, 1 the first tab the flow opened. */
  tab?: number;
  /** Address of the frame the step happens in (matched without its query). */
  frame?: string;
}

export interface ListCapturesOptions {
  /** Captures per page, 1-200 (default 25). */
  limit?: number;
  projectId?: string;
  /**
   * Only captures with this status, or one of these. Queued and running captures are not listed. An
   * empty list is refused: it would list every capture.
   */
  status?: TerminalStatus | TerminalStatus[];
  /** The `nextCursor` of the previous page. */
  cursor?: string;
}

/** A page of `listCaptures()`, newest first. */
export interface ListCapturesResponse {
  captures: Array<Record<string, unknown>>;
  /** Pass as `cursor` to get the next page; null on the last page. */
  nextCursor: string | null;
}

export interface ListRunsOptions {
  projectId: string;
  status?: string;
  flowId?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export type RunStatus = "queued" | "running" | "completed" | "failed" | "blocked" | (string & {});

/** One row of `GET /api/v1/runs`: a Capture Flow run or a standalone capture. */
export interface RunSummary {
  id: string;
  kind: "flow_run" | "capture";
  flowId: string | null;
  title: string;
  mode: string;
  targetUrl: string | null;
  status: RunStatus;
  trigger: string;
  pagesCaptured: number;
  succeededAssets: number;
  totalAssets: number;
  creditsCharged: number;
  durationMs: number;
  errorMessage: string | null;
  startedAt: string;
  completedAt: string | null;
  captures: Array<Record<string, unknown>>;
}

export interface ListRunsResponse {
  runs: RunSummary[];
  summary: {
    totalRuns: number;
    succeededRuns: number;
    failedRuns: number;
    runningRuns: number;
  };
  /** Total number of runs matching the filters (across all pages). */
  total: number;
  limit: number;
  offset: number;
}

export interface DeleteFlowResponse {
  ok: true;
  deletedFlowId: string;
}

export interface DeleteCaptureResponse {
  ok: true;
  deletedCaptureId: string;
}

export interface DeleteAuditResponse {
  ok: true;
  deletedAuditId: string;
}

export interface DeleteComparisonResponse {
  ok: true;
  deletedComparisonId: string;
}

/** A stored audit in {@link PixelhookClient.listAudits} (newest first, at most 100). */
export interface AuditSummary {
  id: string;
  projectId: string;
  flowId: string | null;
  flowRunId: string | null;
  flowName: string | null;
  targetUrl: string;
  scores: Record<string, number> | null;
  findings: unknown[] | null;
  creditsCharged: number;
  createdAt: string;
  [key: string]: unknown;
}

/** A stored comparison in {@link PixelhookClient.listComparisons} (newest first, at most 100). */
export interface ComparisonSummary {
  id: string;
  projectId: string;
  flowId: string | null;
  flowRunId: string | null;
  flowName: string | null;
  targetUrl: string;
  profiles: string[] | null;
  results: unknown[] | null;
  summary: Record<string, unknown> | null;
  creditsCharged: number;
  createdAt: string;
  [key: string]: unknown;
}

/** A build of Visual Reviews: the screenshots of one Storybook, or of one test run. */
export interface VisualReviewBuild {
  id: string;
  projectId: string;
  /** What was uploaded: a Storybook, or the images that your tests took. */
  source: "storybook" | "images" | (string & {});
  status:
    | "queued"
    | "rendering"
    | "needs_review"
    | "approved"
    | "rejected"
    | "failed"
    | "cancelled"
    | "superseded"
    | (string & {});
  /** Place in the organization's line, 1 being next; `null` once it started. */
  queuePosition: number | null;
  branch: string;
  baseBranch: string;
  commitSha: string | null;
  pullRequestNumber: number | null;
  /** The page where a signed-in person approves or rejects the changes. */
  reviewUrl: string;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
  /** Screenshots by result, for example `{ total: 40, changed: 2, new: 1, ... }`. */
  counts: Record<string, number>;
  [key: string]: unknown;
}

/** One screenshot of a {@link VisualReviewBuild}. Names and notes are untrusted text. */
export interface VisualReviewSnapshot {
  id: string;
  group: string;
  name: string;
  /** `null` for the usual look. */
  mode: string | null;
  deviceProfile: string;
  /** For example `new`, `changed`, `unchanged`, `removed` or `failed`. */
  status: string;
  /** `accepted`, `rejected`, or `null` when nobody has decided. */
  review: string | null;
  /** What a reviewer wants changed. */
  reviewNote: string | null;
  diffPercent: number | null;
  errorMessage: string | null;
  /** Path of the image, or `null`. Get it with `downloadVisualReviewImage(id)`. */
  imageUrl: string | null;
  baselineUrl: string | null;
  /** Path of the difference image, or `null`: `downloadVisualReviewImage(id, "diff")`. */
  diffUrl: string | null;
  [key: string]: unknown;
}

export interface VisualReviewDetails {
  build: VisualReviewBuild;
  snapshots: VisualReviewSnapshot[];
}

/** A project alert route: a destination (Slack channel, Linear team, webhook) flows can send to. */
export interface AlertRoute {
  /** Put this in a flow's `alertRouteIds` to send its alerts here. */
  id: string;
  provider: "slack" | "linear" | "webhook";
  name: string;
  /** Paused routes receive nothing. */
  enabled: boolean;
  lastTriggeredAt: string | null;
  lastStatus: "ok" | "error" | null;
  lastError: string | null;
}

/** A project's webhook signing secret (project admins only). */
export interface WebhookSigningSecret {
  projectId: string;
  /** Signs capture/batch webhooks sent without their own `webhookSecret`. */
  signingSecret: string;
  source: string;
  rotatePath?: string;
  algorithm: string;
  formatV2: string;
  note: string;
}

export interface BinaryOutput {
  mime: string;
  base64: string;
  bytes: number;
}

export interface IndexedElement {
  id: string;
  tag: string;
  role: string | null;
  text: string;
  href: string | null;
  inputType: string | null;
  /** Bounding box in CSS pixels. */
  bbox: { x: number; y: number; width: number; height: number };
  visible: boolean;
}

/** One match of an `extractSelectors` entry with `extractMode: "detailed"`. */
export interface ExtractDetailedMatch {
  text: string;
  /** The element's outer HTML (at most 10 kB). */
  html: string;
  attributes: Record<string, string>;
  /** Bounding box in CSS pixels. */
  bbox: { x: number; y: number; width: number; height: number };
}

/** The `json` output with `extractMode: "detailed"`: each key maps to up to 50 matches. */
export type DetailedExtractResult = Record<string, ExtractDetailedMatch[]>;

/** The `metadata` format output. Unknown fields are kept. */
export interface CaptureMetadata {
  title?: string;
  description?: string | null;
  ogTitle?: string | null;
  ogDescription?: string | null;
  ogImage?: string | null;
  canonical?: string | null;
  lang?: string | null;
  jsonLd?: unknown[];
  linkCount?: number;
  imageCount?: number;
  links?: Array<{ text: string; href: string }>;
  /** HTTP status of the main document. */
  httpStatus?: number | null;
  /** Response headers of the main document (lower-case names; `set-cookie` is dropped). */
  responseHeaders?: Record<string, string>;
  /** Every `og:*` meta tag, keyed by property (for example `og:title`). */
  openGraph?: Record<string, string>;
  /** Every `twitter:*` meta tag, keyed by name (for example `twitter:card`). */
  twitter?: Record<string, string>;
  /** Icons declared with `<link rel="icon">` and similar. */
  icons?: Array<{ rel: string; href: string; sizes: string | null }>;
  /** Fonts from `document.fonts` (deduplicated, at most 100). */
  fonts?: Array<{ family: string; weight: string; style: string; status: string }>;
  [key: string]: unknown;
}

/**
 * Capture diagnostics. `CaptureRecord.diagnostics` (from `getCapture`) always has `summary`,
 * `stealth`, `network`, `warnings` and `challengeDetected`; the webhook result can carry more fields.
 * Unknown fields are kept.
 */
export interface CaptureDiagnostics {
  /**
   * One line for people and agents, for example
   * `stealth (auto): used, challenge cleared after retry; proxy (us): 1.2 MB`. `null` when there is
   * nothing to report. Use the structured fields in code.
   */
  summary?: string | null;
  consoleErrors?: string[];
  failedRequests?: number;
  /** The final page was a bot challenge page. */
  challengeDetected?: boolean;
  zeroRetention?: boolean;
  /**
   * Problems that did not fail the capture, for example a wait or click that timed out with
   * `bestAttempt: true`.
   */
  warnings?: string[];
  redactionWarnings?: string[];
  /** What stealth did, when the capture asked for it (`null` otherwise). `used` sets the extra credit. */
  stealth?: StealthDiagnostics | null;
  /** The managed proxy's route, country and bytes, when the capture used it (`null` otherwise). */
  network?: CaptureNetwork | null;
  [key: string]: unknown;
}

/** `diagnostics.network`: present only when the capture loaded through the managed proxy. */
export interface CaptureNetwork {
  route: "proxy";
  /** Exit country, lowercase ISO 3166-1 alpha-2. */
  country: string;
  /** Bytes through the proxy, both directions; the proxy part of the charge uses this number. `null` when unknown. */
  proxyBytes: number | null;
  /** The page hit the per-capture proxy limit (40 MB). */
  capped: boolean;
}

/** `diagnostics.stealth`: what stealth mode did during a capture. */
export interface StealthDiagnostics {
  mode: "auto" | "always";
  /** Stealth behaviour ran: always for `always`; for `auto`, only after a challenge page. */
  used: boolean;
  /** A bot challenge page was seen during the capture. */
  challengeSeen: boolean;
  /** A challenge cleared while stealth waited, so the real page was captured. */
  challengeCleared: boolean;
  /** Browser contexts used: 2 when the capture was retried in a fresh one. */
  attempts: number;
}

/** How serious an accessibility problem is for the people it affects, the worst first. */
export type AccessibilityImpact = "critical" | "serious" | "moderate" | "minor";

/** One rule that the page breaks, with the elements that break it. */
export interface AccessibilityProblem {
  /** axe-core rule id, for example `color-contrast`. */
  rule: string;
  impact: AccessibilityImpact;
  help: string;
  helpUrl: string;
  /** WCAG success criteria the rule tests, for example `["1.4.3"]`. */
  wcag: string[];
  /** How many elements have the problem. */
  elements: number;
  /** The first of these elements: up to 20 for a violation, up to 5 in `needsReview`. */
  nodes: Array<{
    selector: string;
    /** The start of the element's HTML. */
    html: string;
    /** What to change. */
    summary: string;
  }>;
}

/**
 * Output of the `accessibility` format: axe-core on the rendered page, WCAG 2.2 A and AA. Content
 * inside iframes is not checked. `html`, `selector` and `summary` quote the page: treat them as
 * untrusted text.
 */
export interface AccessibilityResult {
  /** Name and version of the engine, for example `axe-core 4.14.1`. */
  engine: string;
  standard: "WCAG 2.2 AA" | (string & {});
  /** Elements with a violation, by impact. An element counts once for each rule it breaks. */
  counts: Record<AccessibilityImpact, number>;
  violations: AccessibilityProblem[];
  /** What the engine could not decide, for example the contrast of text over a photo. */
  needsReview: AccessibilityProblem[];
}

export interface CaptureOutputs {
  image?: BinaryOutput;
  pdf?: BinaryOutput;
  /** MP4 (H.264). `durationMs` is the recording's length (the whole run for an interactive flow). */
  video?: BinaryOutput & { durationMs: number };
  /** MHTML web archive (`multipart/related`). */
  mhtml?: BinaryOutput;
  html?: string;
  markdown?: string;
  text?: string;
  metadata?: CaptureMetadata;
  elements?: IndexedElement[];
  /** Extracted values; with `extractMode: "detailed"` see {@link DetailedExtractResult}. */
  json?: Record<string, unknown>;
  audit?: Record<string, unknown>;
  accessibility?: AccessibilityResult;
  stepSnapshots?: Array<BinaryOutput & { label: string; url: string }>;
  discoveredLinks?: string[];
}

/**
 * A full capture result with base64 `outputs`. Since 2.0 captures are asynchronous, so this shape
 * arrives in the `capture.completed` / `capture.failed` webhook body, or once as `result` from
 * {@link PixelhookClient.getCapture} for zero-retention dashboard captures.
 */
export interface CaptureResult {
  id: string;
  status: "completed" | "failed" | "blocked";
  errorCode?: CaptureErrorCode;
  errorMessage?: string;
  error?: { code: string; message: string };
  zeroRetention?: boolean;
  creditsCharged?: number;
  durationMs?: number;
  httpStatus?: number | null;
  pageTitle?: string | null;
  /** The URL the page ended on after redirects (`null` for HTML input and zero-retention captures). */
  finalUrl?: string | null;
  viewport?: { width: number; height: number };
  deviceProfile?: string;
  outputs: CaptureOutputs;
  byosDelivery?: ByosDelivery;
  diagnostics?: CaptureDiagnostics;
  cached?: boolean;
  cacheAgeSeconds?: number;
  [key: string]: unknown;
}

/** Events POSTed to a job's `webhookUrl`. A blocked capture is sent as `capture.failed`. */
export type WebhookEvent =
  | "capture.completed"
  | "capture.failed"
  | "audit.completed"
  | "audit.failed"
  | "comparison.completed"
  | "comparison.failed"
  | "batch.completed";

/**
 * Body of a `capture.completed` / `capture.failed` webhook: the full {@link CaptureResult} plus the
 * event and `jobId` (the same value as `id`, `cap_...`). With `status: "blocked"` the event is
 * `capture.failed`. Each page of a batch adds `batchId`, `batchIndex` and `url`; `jobId` and `id`
 * are null only for a batch page that failed before a capture was created.
 */
export type CaptureWebhookPayload = {
  [K in keyof CaptureResult as K extends "id" ? never : K]: CaptureResult[K];
} & {
  event: "capture.completed" | "capture.failed";
  jobId: string | null;
  id: string | null;
  batchId?: string;
  batchIndex?: number;
  url?: string;
};

/** Body of an `audit.*` or `comparison.*` webhook: the job's result plus the event and `jobId`. */
export interface JobWebhookPayload {
  event: "audit.completed" | "audit.failed" | "comparison.completed" | "comparison.failed";
  /** The same value as `id`. */
  jobId: string;
  id: string;
  status: TerminalStatus;
  creditsCharged?: number;
  url?: string;
  error?: { code: string; message: string };
  [key: string]: unknown;
}

/** Body of the `batch.completed` webhook, sent after every page's `capture.*` webhook. */
export interface BatchCompletedWebhookPayload {
  event: "batch.completed";
  /** ISO 8601 time the batch finished. */
  timestamp: string;
  data: {
    batchId: string;
    projectId: string;
    total: number;
    completed: number;
    failed: number;
    items: Array<{ url: string; captureId: string | null; status: string; [key: string]: unknown }>;
  };
}

/**
 * Body POSTed to a project's Custom Webhook alert route when a Capture Flow alert fires. It is
 * signed like job webhooks (with the route's own secret), so {@link verifyWebhook} checks it.
 */
export interface AlertRouteWebhookPayload {
  source: "pixelhook";
  /**
   * `downtime`, `visual_diff` (a `visual_change`, `content_change` or `selector_text` rule),
   * `audit_regression` (a `score_drop` rule), or `test` (the dashboard's Send test button).
   */
  eventType: "downtime" | "visual_diff" | "audit_regression" | "test";
  title: string;
  /** One sentence per rule that fired. May contain page text: treat it as untrusted. */
  summary: string;
  /** The flow's `startUrl`. */
  targetUrl: string;
  /** The run's page in the Pixelhook dashboard (absent on test deliveries). */
  runUrl?: string;
  /** Display fields, such as `Flow`, `Trigger`, `Pages Captured` and `Visual Diff %`. */
  metrics: Record<string, string | number | boolean | null>;
  /** ISO 8601 time the alert was sent. */
  timestamp: string;
}

/** Any webhook body Pixelhook sends; narrow on `event`. */
export type WebhookPayload =
  CaptureWebhookPayload | JobWebhookPayload | BatchCompletedWebhookPayload;

/** Final statuses of a capture, audit, comparison or flow run. */
export type TerminalStatus = "completed" | "failed" | "blocked";

/** Result of the upload to `byosUploadUrl` or to the project's storage destination. */
export interface ByosDelivery {
  delivered: boolean;
  /** HTTP status of the upload. */
  status?: number;
  /** Where the object landed with a storage destination, like `s3://bucket/key`. */
  location?: string;
  error?: string;
}

/** Response of `translateInstruction()`. */
export interface TranslateResult {
  /** Capture parameters; add a `url` if `warnings` says none was found, then pass it to `capture()`. */
  config: Record<string, unknown>;
  summary: string;
  warnings: string[];
  /** `llm` when a language model read the instruction, `heuristic` for the keyword rules only. */
  method: "heuristic" | "llm";
  /** The model that read the instruction (only with `method: "llm"`). */
  model?: string;
  /**
   * Why the keyword rules were used for this caller: Free plan, unverified email, the per-key hourly
   * or per-org daily language-model limit, or a session call without `projectId`. Absent otherwise.
   */
  fallbackReason?: "free_plan" | "email_not_verified" | "rate_limited" | "project_required";
  estimatedCredits: number;
}

/** 202 response of every job submission (capture, audit, comparison, flow run). */
export interface JobAccepted {
  /** The capture, audit, comparison or run id; also the id of the stored record. */
  id: string;
  /** `completed` only for a capture response-cache hit (`cached: true`). */
  status: "queued" | "running" | "completed" | (string & {});
  /** Path to poll, e.g. `/api/v1/captures/cap_123`. */
  statusUrl: string;
  zeroRetention?: boolean;
  estimatedCredits?: number;
  webhookUrl?: string;
  cached?: boolean;
  cacheAgeSeconds?: number;
  creditsCharged?: number;
  /** Request fields the API ignored because it does not know them, with a did-you-mean hint. */
  warnings?: string[];
}

/** A job that has no stored record yet: queued, running, or failed before it ran. */
export interface JobStatus {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  error?: { code: string; message: string };
  projectId?: string;
  zeroRetention?: boolean;
  /** While `queued`: the job's 1-based place among the jobs waiting for the same pool, when known. */
  queuePosition?: number;
  /** Outcome of the job's webhook; only for jobs submitted with `webhookUrl`. */
  webhookDelivery?: WebhookDelivery;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

/**
 * Outcome of a job's webhook (only for jobs submitted with `webhookUrl`). Deliveries are retried up
 * to 3 times on network errors, 5xx, 408 and 429.
 */
export interface WebhookDelivery {
  status: "pending" | "delivered" | "failed";
  attempts: number;
  /** HTTP status your endpoint returned on the last attempt. */
  lastStatusCode: number | null;
  /** Why the last attempt failed (truncated; URL query strings removed). */
  lastError: string | null;
  lastAttemptAt: string | null;
}

/**
 * A finished, stored capture (`GET /api/v1/captures/:id`). Extracted text outputs are in
 * `extractedJson`; download binaries with {@link PixelhookClient.downloadArtifact}. Zero-retention
 * captures store no outputs.
 */
export interface CaptureRecord {
  id: string;
  status: TerminalStatus | (string & {});
  projectId?: string;
  zeroRetention?: boolean;
  errorCode?: CaptureErrorCode | null;
  errorMessage?: string | null;
  creditsCharged?: number;
  durationMs?: number | null;
  httpStatus?: number | null;
  pageTitle?: string | null;
  targetUrl?: string | null;
  /** The URL the page ended on after redirects (`null` for HTML input and zero-retention captures). */
  finalUrl?: string | null;
  /** When the capture was submitted (ISO 8601). */
  createdAt?: string;
  /** When a browser started the capture. `null` for captures that never ran. */
  startedAt?: string | null;
  /** When the capture finished (ISO 8601). */
  completedAt?: string | null;
  /** When the stored capture and its artifacts are deleted under the plan's retention. */
  expiresAt?: string | null;
  extractedJson?: {
    markdown?: string;
    text?: string;
    metadata?: CaptureMetadata;
    elements?: IndexedElement[];
    json?: Record<string, unknown>;
    audit?: Record<string, unknown>;
    accessibility?: AccessibilityResult;
    [key: string]: unknown;
  } | null;
  hasArtifact?: boolean;
  /** Where the artifact went when the capture uploaded to `byosUploadUrl` or a storage destination. */
  byosDelivery?: ByosDelivery | null;
  /**
   * What happened during the capture: `summary`, `stealth`, `network` (managed proxy),
   * `warnings` (for example from `bestAttempt`) and `challengeDetected`. No page content.
   */
  diagnostics?: CaptureDiagnostics;
  /** The managed proxy's route, country and bytes (the same as `diagnostics.network`); only when it was used. */
  network?: CaptureNetwork;
  /** Interactive flows: the step that failed, else `null`. */
  failedStep?: unknown;
  /** Outcome of the capture's webhook; only for captures submitted with `webhookUrl`. */
  webhookDelivery?: WebhookDelivery;
  /** All stored diagnostics. Its fields can change; read `diagnostics` for the documented subset. */
  diagnosticsJson?: CaptureDiagnostics | null;
  [key: string]: unknown;
}

export interface GetCaptureResponse {
  capture: CaptureRecord | JobStatus;
  /** Zero-retention dashboard captures only, returned once. */
  result?: CaptureResult;
}

/**
 * A finished audit. The report of a zero-retention audit is not stored: it goes to `webhookUrl`, and
 * `scores` and `findings` are not set here.
 */
export interface AuditReport {
  id: string;
  status: TerminalStatus | (string & {});
  projectId?: string;
  /** `true` when the organization, project or API key requires zero retention. */
  zeroRetention?: boolean;
  targetUrl?: string;
  scores?: Record<string, number>;
  findings?: unknown[];
  creditsCharged?: number;
  createdAt?: string;
  [key: string]: unknown;
}

export interface FlowRun {
  id: string;
  flowId: string;
  status: RunStatus;
  trigger?: string;
  pagesCaptured: number;
  creditsCharged: number;
  errorMessage: string | null;
  stepErrors?: unknown[];
  startedAt: string;
  completedAt: string | null;
  [key: string]: unknown;
}

/** Options for a request that submits a job (captures, batches, audits, comparisons, flow runs). */
export interface SubmitOptions {
  /**
   * Sent as the `Idempotency-Key` header (1-255 printable ASCII characters, no spaces). The SDK
   * generates a UUID for every call when you omit it and reuses it on that call's retries, so a
   * retried submission never creates a second job. Pass your own key (for example a job id from
   * your database) to make a submission safe to repeat across processes or restarts: the API
   * replays the first response for 24 hours.
   */
  idempotencyKey?: string;
}

/** Polling options for the `capture()`, `audit()`, `compare()` and `runFlow()` helpers. */
export interface WaitOptions extends SubmitOptions {
  /**
   * Give up this many milliseconds after the job was submitted (default 600000), retries of a poll
   * included. Rejects with code `JOB_TIMEOUT`; the job keeps running.
   */
  timeoutMs?: number;
  /** First delay between polls in milliseconds (default 1000; grows to 5000). */
  intervalMs?: number;
}

/** Delivery options for asynchronous audits and comparisons. */
export interface JobDeliveryOptions {
  projectId?: string;
  /** The result is POSTed here when the job finishes (signed with `X-Pixelhook-*` headers). */
  webhookUrl?: string;
  webhookSecret?: string;
}

/** {@link PixelhookClient.audit} / {@link PixelhookClient.submitAudit} as one options object. */
export interface AuditOptions extends JobDeliveryOptions {
  url: string;
}

/** {@link PixelhookClient.compare} / {@link PixelhookClient.submitComparison} as one options object. */
export interface CompareOptions extends JobDeliveryOptions {
  url: string;
  /** 2-4 device profile ids (default `["desktop", "iphone_15_pro"]`). */
  profiles?: string[];
}

/**
 * Capture options a preset can store: every capture option except the secrets (`headers`,
 * `cookies`, `httpAuth`, `proxy`), which are sent with each request instead.
 */
export type CapturePresetOptions = Omit<
  CaptureRenderOptions,
  "headers" | "cookies" | "httpAuth" | "proxy"
>;

/** A named, project-scoped set of capture options (`/api/v1/presets`). */
export interface CapturePreset {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  options: CapturePresetOptions;
  createdAt: string;
}

export interface CreatePresetOptions {
  /** Unique in the project (case-insensitive), 1-100 characters. */
  name: string;
  description?: string | null;
  options: CapturePresetOptions;
  /** Defaults to the API key's project. */
  projectId?: string;
}

export interface UpdatePresetOptions {
  name?: string;
  description?: string | null;
  /** Replaces the preset's options. */
  options?: CapturePresetOptions;
}

export interface DeletePresetResponse {
  ok: true;
  deletedPresetId: string;
}

export interface ComparisonRun {
  profile: string;
  status: string;
  durationMs: number;
  viewport: { width: number; height: number };
  pageTitle: string | null;
  textLength: number;
  imageBase64: string | null;
  imageMime: string | null;
  /** Text length relative to the first profile, in percent (the first profile is 100). */
  contentParityPct: number;
  /** Render time difference to the first profile, in milliseconds (the first profile is 0). */
  latencyDeltaMs: number;
}

export interface ComparisonResult {
  id: string;
  status?: TerminalStatus | (string & {});
  url: string;
  zeroRetention: boolean;
  creditsCharged: number;
  summary: { profilesCompared: number; succeeded: number; textLengthDeltaMax: number };
  results: ComparisonRun[];
}

/**
 * `capabilities()`: live capability metadata. Only the fields below are typed; the response has
 * more (formats, device profiles, limits, plans and others) and they are kept.
 */
export interface Capabilities {
  /** The API's version. */
  version?: string;
  /** Stealth mode: its modes, default, extra credits, challenge wait and the plans that include it. */
  stealth?: {
    modes: StealthMode[];
    defaultMode: StealthMode;
    credits: number;
    challengeWaitMs: number;
    plans: string[];
  };
  /**
   * Whether this deployment can load pages through the managed proxy right now, and the countries
   * it accepts. When `available` is false, `proxyMode: "always"` fails with the free `PROXY_UNAVAILABLE`.
   */
  managedProxy?: { available: boolean; countries: string[] };
  [key: string]: unknown;
}

export interface PixelhookClientConfig {
  /** Spaces and line breaks around the key (for example from a secret file) are removed. */
  apiKey: string;
  baseUrl?: string;
  /**
   * Abort a request that has not completed after this many milliseconds (default 60000).
   * Pass `0` to disable the timeout.
   */
  timeoutMs?: number;
  /**
   * How many times a failed request is retried (default 2; `0` disables retries). GET and DELETE
   * are retried on network errors, timeouts and HTTP 408, 429, 500, 502, 503 and 504. When a
   * repeated DELETE finds nothing to delete, the first attempt did it, so the call succeeds. Job
   * submissions (captures, batches, audits, comparisons, flow runs) send an `Idempotency-Key`, so
   * they are retried like GET (and on 409 `IDEMPOTENCY_KEY_IN_USE`) without creating a second job.
   * Other POST, PATCH and PUT requests are retried only when the server certainly did not process
   * them: HTTP 429, HTTP 503 with `Retry-After`, and connection failures before the request was
   * sent. Delays grow
   * exponentially (500 ms, 1 s, 2 s, ... up to 8 s, plus up to 250 ms jitter); a `Retry-After`
   * header is honored (capped at 60 s).
   */
  maxRetries?: number;
  /**
   * The project's render signing key, for {@link PixelhookClient.createSignedRenderUrl}. Only on
   * servers: the secret must never reach a browser bundle.
   */
  renderSigningKey?: RenderSigningKey;
}

/** The SDK version, sent as `User-Agent` / `X-Pixelhook-Client: pixelhook-js/<version>`. */
export const SDK_VERSION = "3.6.0";

const CLIENT_ID = `pixelhook-js/${SDK_VERSION}`;
const DEFAULT_BASE_URL = "https://pixelhook.dev";
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_WAIT_TIMEOUT_MS = 10 * 60_000;
const TERMINAL_STATUSES = new Set(["completed", "failed", "blocked"]);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class PixelhookError extends Error {
  readonly code?: string;
  readonly status: number;
  /**
   * The parsed JSON response body, when there was one. For example a failed capture (HTTP 422)
   * still carries its `outputs` and `id` here.
   */
  readonly body?: unknown;

  constructor(message: string, status: number, code?: string, body?: unknown) {
    super(message);
    this.name = "PixelhookError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

/**
 * The request could not reach Pixelhook, or the connection broke (code `CONNECTION_ERROR`,
 * status 0). Thrown after all retries are used up; `cause` holds the underlying error.
 */
export class PixelhookConnectionError extends PixelhookError {
  declare readonly code: "CONNECTION_ERROR";
  /** `request`: no response arrived. `response`: the response broke off while it was read. */
  readonly phase: "request" | "response";
  /** How many attempts were made, retries included. */
  readonly attempts: number;

  constructor(
    message: string,
    options: { phase: "request" | "response"; attempts: number; cause?: unknown },
  ) {
    super(message, 0, "CONNECTION_ERROR");
    this.name = "PixelhookConnectionError";
    this.phase = options.phase;
    this.attempts = options.attempts;
    this.cause = options.cause;
  }
}

// --- Retries ---

const RETRY_STATUSES_IDEMPOTENT = new Set([408, 429, 500, 502, 503, 504]);
/** Connection failures that happen before any byte of the request was sent. */
const PRE_SEND_ERROR_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);
const MAX_RETRY_AFTER_MS = 60_000;

function isIdempotent(method: string): boolean {
  return method === "GET" || method === "DELETE" || method === "HEAD";
}

/** A random UUID v4 for `Idempotency-Key` (Web Crypto when available). */
export function generateIdempotencyKey(): string {
  const webCrypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (webCrypto && typeof webCrypto.randomUUID === "function") return webCrypto.randomUUID();
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16));
  hex[12] = "4";
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Collect `code` values from an error and its `cause` chain (undici: `err.cause.code`). */
function errorCodes(err: unknown, depth = 0): string[] {
  if (!err || typeof err !== "object" || depth > 4) return [];
  const e = err as { code?: unknown; cause?: unknown; errors?: unknown };
  const codes = typeof e.code === "string" ? [e.code] : [];
  codes.push(...errorCodes(e.cause, depth + 1));
  // Happy-eyeballs connects to several addresses and reports an AggregateError.
  if (Array.isArray(e.errors))
    for (const sub of e.errors) codes.push(...errorCodes(sub, depth + 1));
  return codes;
}

function isPreSendFailure(err: unknown): boolean {
  return errorCodes(err).some((code) => PRE_SEND_ERROR_CODES.has(code));
}

/** `Retry-After` in milliseconds (delta seconds or HTTP date), capped at 60 s; `null` if absent. */
function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | null {
  if (value == null) return null;
  const text = value.trim();
  if (!text) return null;
  if (/^\d+(\.\d+)?$/.test(text)) return Math.min(Number(text) * 1000, MAX_RETRY_AFTER_MS);
  const date = Date.parse(text);
  if (Number.isNaN(date)) return null;
  return Math.min(Math.max(0, date - now), MAX_RETRY_AFTER_MS);
}

/** Exponential backoff for retry number `attempt` (0-based): `min(500 ms * 2^n, 8 s)` + 0-250 ms. */
function backoffMs(attempt: number): number {
  return Math.min(500 * 2 ** attempt, 8000) + Math.random() * 250;
}

function isTimeoutError(err: unknown): boolean {
  return err instanceof PixelhookError && err.code === "TIMEOUT";
}

// --- Locally signed render URLs (v2) ---

const RENDER_FORMATS = new Set(["png", "jpeg", "avif", "pdf"]);
/** Order of the `redact` parameter; fixed by the signing contract. */
const RENDER_REDACT_KEYS = ["emails", "phones", "creditCards", "ssn", "tokens"] as const;
const DEFAULT_RENDER_EXPIRY_SECONDS = 30 * 86_400;
const MAX_RENDER_EXPIRY_SECONDS = 400 * 86_400;
const MAX_RENDER_URL_LENGTH = 2000;

function assertInteger(name: string, value: number, min: number, max: number): void {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}`);
  }
}

function assertNonEmptyString(name: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${name} must be a non-empty string`);
  }
}

/** The API joins the signed fields with `|`, so it refuses a render URL with one inside a field. */
function assertNoSeparator(name: string, value: string): void {
  if (value.includes("|")) {
    throw new Error(`${name} must not contain "|" (percent-encode it as %7C)`);
  }
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const subtle = await getSubtleCrypto();
  const encoder = new TextEncoder();
  const key = await subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(await subtle.sign("HMAC", key, encoder.encode(message)));
}

/**
 * Build a signed render URL (v2) locally, with the project's render signing key. No network
 * request is made, so it is fast enough to call for every `<img>` you render. Works in Node 18+,
 * Deno, Bun and edge runtimes (Web Crypto).
 *
 * The signing secret must stay on your server: never put it in a browser bundle. Anyone with the
 * secret can create render URLs that spend your project's credits. Rotating the key in the
 * dashboard invalidates every URL signed with the old one.
 *
 * Defaults: format `png`, deviceProfile `desktop`, fullPage `false`, colorScheme `light`,
 * cacheTtl `86400`, expiry 30 days (at most 400 days).
 */
export async function createSignedRenderUrl(
  options: LocalSignedRenderUrlOptions,
  credentials: RenderSigningCredentials,
): Promise<LocalSignedRenderUrl> {
  if (!options || typeof options !== "object") throw new Error("options are required");
  if (!credentials || typeof credentials !== "object") throw new Error("credentials are required");
  const { projectId, keyId, signingSecret } = credentials;
  assertNonEmptyString("projectId", projectId);
  assertNoSeparator("projectId", projectId);
  assertNonEmptyString("keyId", keyId);
  assertNonEmptyString("signingSecret", signingSecret);
  if (keyId.startsWith("prs_")) {
    throw new Error("keyId looks like a signing secret (prs_...); pass the key id (rsk_...)");
  }
  const baseUrl = validateBaseUrl(credentials.baseUrl ?? DEFAULT_BASE_URL);

  assertNonEmptyString("url", options.url);
  assertNoSeparator("url", options.url);
  if (options.url.length > MAX_RENDER_URL_LENGTH) {
    throw new Error(`url must be at most ${MAX_RENDER_URL_LENGTH} characters`);
  }
  let target: URL;
  try {
    target = new URL(options.url);
  } catch {
    throw new Error("url must be an absolute http:// or https:// URL");
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new Error("url must be an absolute http:// or https:// URL");
  }

  const format = options.format ?? "png";
  if (!RENDER_FORMATS.has(format)) throw new Error("format must be png, jpeg, avif or pdf");
  const deviceProfile = options.deviceProfile ?? "desktop";
  assertNonEmptyString("deviceProfile", deviceProfile);
  assertNoSeparator("deviceProfile", deviceProfile);
  const colorScheme = options.colorScheme ?? "light";
  if (colorScheme !== "light" && colorScheme !== "dark") {
    throw new Error("colorScheme must be light or dark");
  }
  const fullPage = options.fullPage ? "1" : "0";
  const cacheTtl = options.cacheTtl ?? 86_400;
  assertInteger("cacheTtl", cacheTtl, 0, 2_592_000);
  if (options.resizeWidth !== undefined) {
    assertInteger("resizeWidth", options.resizeWidth, 16, 3840);
  }

  const nowSeconds = Math.floor((options.now ?? Date.now()) / 1000);
  let exp: number;
  if (options.expiresAt !== undefined) {
    exp =
      options.expiresAt instanceof Date
        ? Math.floor(options.expiresAt.getTime() / 1000)
        : options.expiresAt;
    if (!Number.isInteger(exp)) throw new Error("expiresAt must be a Date or integer unix seconds");
  } else {
    const expiresIn = options.expiresInSeconds ?? DEFAULT_RENDER_EXPIRY_SECONDS;
    assertInteger("expiresInSeconds", expiresIn, 1, MAX_RENDER_EXPIRY_SECONDS);
    exp = nowSeconds + expiresIn;
  }
  if (exp <= nowSeconds) throw new Error("The render URL expiry must be in the future");
  if (exp > nowSeconds + MAX_RENDER_EXPIRY_SECONDS) {
    throw new Error("The render URL expiry must be at most 400 days ahead");
  }

  const redact = options.redaction
    ? RENDER_REDACT_KEYS.filter((k) => Boolean(options.redaction?.[k])).join(",")
    : "";

  const fields: Array<[string, string]> = [
    ["projectId", projectId],
    ["url", options.url],
    ["format", format],
    ["deviceProfile", deviceProfile],
    ["fullPage", fullPage],
    ["colorScheme", colorScheme],
    ["cacheTtl", String(cacheTtl)],
    ["exp", String(exp)],
  ];
  let canonical = `v2|${keyId}|${fields.map(([, v]) => v).join("|")}`;
  if (options.resizeWidth !== undefined) {
    fields.push(["resizeWidth", String(options.resizeWidth)]);
    canonical += `|w=${options.resizeWidth}`;
  }
  if (redact) {
    fields.push(["redact", redact]);
    canonical += `|r=${redact}`;
  }
  const sig = await hmacSha256Hex(signingSecret, canonical);
  const query = new URLSearchParams([...fields, ["sv", "2"], ["kid", keyId], ["sig", sig]]);
  const relativePath = `/api/v1/render?${query.toString()}`;
  const signedUrl = `${baseUrl}${relativePath}`;
  return {
    signedUrl,
    relativePath,
    expiresAt: new Date(exp * 1000).toISOString(),
    exp,
    htmlEmbed: `<img src="${signedUrl.replace(/&/g, "&amp;")}" alt="Website screenshot" loading="lazy" />`,
  };
}

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

function validateBaseUrl(baseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error("PixelhookClient baseUrl must be an absolute URL, e.g. https://pixelhook.dev");
  }
  const isLocal = LOCAL_HOSTNAMES.has(parsed.hostname.toLowerCase());
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal)) {
    throw new Error(
      "PixelhookClient baseUrl must use https:// (http:// is only allowed for localhost/127.0.0.1)",
    );
  }
  return baseUrl.replace(/\/+$/, "");
}

async function getSubtleCrypto(): Promise<SubtleCrypto> {
  const globalCrypto = (globalThis as { crypto?: Crypto }).crypto;
  if (globalCrypto?.subtle) return globalCrypto.subtle;
  try {
    // Node 18 without the global Web Crypto object.
    const specifier = "node:crypto";
    const mod = (await import(/* @vite-ignore */ specifier)) as { webcrypto?: Crypto };
    if (mod.webcrypto?.subtle) return mod.webcrypto.subtle;
  } catch {
    // fall through
  }
  throw new Error("The Web Crypto API is not available in this runtime");
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export interface VerifyWebhookOptions {
  /**
   * Maximum allowed difference in seconds between `X-Pixelhook-Timestamp` and the current time
   * (default 300). Pass `0` or `null` to skip the freshness check.
   */
  toleranceSeconds?: number | null;
  /** Override the current time (milliseconds since the epoch); for tests. */
  now?: number;
}

function toBytes(payload: string | Uint8Array | ArrayBuffer): Uint8Array {
  if (typeof payload === "string") return new TextEncoder().encode(payload);
  return payload instanceof Uint8Array ? payload : new Uint8Array(payload);
}

function parseSignatureHeader(value: string | null | undefined): Uint8Array | null {
  if (!value) return null;
  const header = value.trim();
  if (!header.toLowerCase().startsWith("sha256=")) return null;
  return hexToBytes(header.slice("sha256=".length).trim());
}

async function hmacVerify(secret: string, mac: Uint8Array, data: Uint8Array): Promise<boolean> {
  const subtle = await getSubtleCrypto();
  const key = await subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  // subtle.verify performs a constant-time comparison of the MAC.
  return subtle.verify("HMAC", key, mac as BufferSource, data as BufferSource);
}

/**
 * Verify a Pixelhook webhook delivery.
 *
 * Pixelhook signs every delivery with
 * `X-Pixelhook-Signature-V2: sha256=<hex HMAC-SHA256("<timestamp>.<rawBody>")>` and sends
 * `X-Pixelhook-Timestamp: <unix seconds>`. The timestamp is covered by the signature and checked
 * against `toleranceSeconds`, which blocks replays.
 *
 * @param payload The raw request body exactly as received (string or bytes) — not re-serialized JSON.
 * @param signature The `X-Pixelhook-Signature-V2` header value.
 * @param timestamp The `X-Pixelhook-Timestamp` header value (unix seconds).
 * @param secret Your webhook signing secret.
 * @param options `toleranceSeconds` (default 300; `0`/`null` skips the freshness check).
 * @returns `true` only if the signature is valid (compared in constant time) and the delivery is fresh.
 */
export async function verifyWebhookSignature(
  payload: string | Uint8Array | ArrayBuffer,
  signature: string | null | undefined,
  timestamp: string | number | null | undefined,
  secret: string,
  options: VerifyWebhookOptions = {},
): Promise<boolean> {
  const toleranceSeconds = options.toleranceSeconds === undefined ? 300 : options.toleranceSeconds;
  const now = options.now ?? Date.now();
  if (!secret || payload == null || timestamp == null || timestamp === "") return false;
  const tsText = String(timestamp).trim();
  if (!/^\d{1,12}$/.test(tsText)) return false;
  const provided = parseSignatureHeader(signature);
  if (!provided) return false;
  const body = toBytes(payload);
  const prefix = new TextEncoder().encode(`${tsText}.`);
  const signed = new Uint8Array(prefix.length + body.length);
  signed.set(prefix, 0);
  signed.set(body, prefix.length);
  if (!(await hmacVerify(secret, provided, signed))) return false;
  if (toleranceSeconds && toleranceSeconds > 0) {
    if (Math.abs(now - Number(tsText) * 1000) > toleranceSeconds * 1000) return false;
  }
  return true;
}

type HeaderSource =
  { get(name: string): string | null } | Record<string, string | string[] | undefined>;

function readHeader(headers: HeaderSource, name: string): string | null {
  if (typeof (headers as { get?: unknown }).get === "function") {
    return (headers as { get(name: string): string | null }).get(name);
  }
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(
    headers as Record<string, string | string[] | undefined>,
  )) {
    if (key.toLowerCase() === lower) {
      return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
    }
  }
  return null;
}

/**
 * Verify a Pixelhook webhook delivery straight from its request headers (a `Headers` object or a
 * plain object such as Node's `req.headers`): reads `X-Pixelhook-Signature-V2` and
 * `X-Pixelhook-Timestamp` and calls `verifyWebhookSignature`.
 */
export function verifyWebhook(
  payload: string | Uint8Array | ArrayBuffer,
  headers: HeaderSource,
  secret: string,
  options: VerifyWebhookOptions = {},
): Promise<boolean> {
  return verifyWebhookSignature(
    payload,
    readHeader(headers, "x-pixelhook-signature-v2"),
    readHeader(headers, "x-pixelhook-timestamp"),
    secret,
    options,
  );
}

const DEFAULT_COMPARE_PROFILES = ["desktop", "iphone_15_pro"];

/** Copies `compare()` options, filling in the default profiles. */
function compareBody(options: CompareOptions): CompareOptions & { profiles: string[] } {
  assertOptionsObject("compare", options);
  const { profiles = DEFAULT_COMPARE_PROFILES, ...rest } = options;
  return { ...rest, profiles };
}

function assertOptionsObject(method: string, value: unknown): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${method}() takes an options object with a url.`);
  }
}

/**
 * The key without surrounding whitespace. A key that cannot go in a header is refused here, with a
 * message that leaves it out: `fetch` would quote the whole header, key included, in its error.
 */
function validateApiKey(apiKey: unknown): string {
  const key = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!key) throw new Error("PixelhookClient requires an apiKey");
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error(
      "PixelhookClient apiKey contains a space, line break or other character that API keys never have",
    );
  }
  return key;
}

/**
 * Refuses an empty, `.` or `..` id: `fetch` resolves dot segments, so the request would go to
 * another endpoint (`getCapture(".")` would list captures).
 */
function assertPathSegments(path: string): void {
  const segments = path.split("?")[0].split("/").slice(1);
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new TypeError('An id must not be empty, "." or ".."');
  }
}

const MAX_REDIRECTS = 5;

/**
 * `fetch`, except that a request body (which can hold `webhookSecret`, `httpAuth` or cookies) is
 * never sent on to another origin: only same-origin 307 and 308 redirects are followed. Any other
 * redirect response is returned as it is.
 */
async function fetchKeepingBody(url: string, init: RequestInit): Promise<Response> {
  if (init.body == null) return fetch(url, init);
  let target = url;
  for (let redirects = 0; ; redirects += 1) {
    const res = await fetch(target, { ...init, redirect: "manual" });
    if ((res.status !== 307 && res.status !== 308) || redirects >= MAX_REDIRECTS) return res;
    const location = res.headers.get("location");
    const next = location ? new URL(location, target) : null;
    if (!next || next.origin !== new URL(target).origin) return res;
    await res.body?.cancel();
    target = next.href;
  }
}

/** The end of a wait: requests and retry delays stop there, and `error()` is thrown. */
interface WaitDeadline {
  at: number;
  error: () => PixelhookError;
}

/** Longest delay a timer supports; a longer one would fire at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

export class PixelhookClient {
  // Not enumerable (see the constructor), so console.log and JSON.stringify leave the secrets out.
  declare private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  declare private readonly renderSigningKey?: RenderSigningKey;

  constructor({
    apiKey,
    baseUrl = DEFAULT_BASE_URL,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    renderSigningKey,
  }: PixelhookClientConfig) {
    const key = validateApiKey(apiKey);
    if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs < 0) {
      throw new Error("PixelhookClient timeoutMs must be a non-negative number of milliseconds");
    }
    if (typeof maxRetries !== "number" || !Number.isInteger(maxRetries) || maxRetries < 0) {
      throw new Error("PixelhookClient maxRetries must be a non-negative integer");
    }
    if (renderSigningKey !== undefined) {
      assertNonEmptyString("renderSigningKey.keyId", renderSigningKey?.keyId);
      assertNonEmptyString("renderSigningKey.secret", renderSigningKey?.secret);
    }
    Object.defineProperties(this, {
      apiKey: { value: key, writable: true, enumerable: false },
      renderSigningKey: { value: renderSigningKey, writable: true, enumerable: false },
    });
    this.baseUrl = validateBaseUrl(baseUrl);
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
  }

  private baseHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      "User-Agent": CLIENT_ID,
      "X-Pixelhook-Client": CLIENT_ID,
    };
  }

  private timeoutError(): PixelhookError {
    return new PixelhookError(
      `Pixelhook request timed out after ${this.timeoutMs}ms`,
      0,
      "TIMEOUT",
    );
  }

  /**
   * One HTTP exchange with the configured timeout (per attempt) and retry policy. `read` consumes
   * the body of every response, including responses that are retried. A timeout surfaces as
   * `PixelhookError` code `TIMEOUT`; other network failures as {@link PixelhookConnectionError}.
   * `repeated` is true when the server may have processed an earlier attempt.
   */
  private async send<R>(
    url: string,
    init: RequestInit,
    read: (res: Response) => Promise<R>,
    {
      hasIdempotencyKey = false,
      deadline,
    }: { hasIdempotencyKey?: boolean; deadline?: WaitDeadline } = {},
  ): Promise<{ res: Response; data: R; repeated: boolean }> {
    const method = (init.method ?? "GET").toUpperCase();
    // A POST with an Idempotency-Key is deduplicated by the server, so it is as safe to repeat as
    // a GET: the retry gets the first attempt's response instead of a second job.
    const idempotent = isIdempotent(method) || hasIdempotencyKey;
    const pause = async (ms: number) => {
      if (deadline && Date.now() + ms > deadline.at) throw deadline.error();
      await sleep(ms);
    };
    let repeated = false;
    for (let attempt = 0; ; attempt += 1) {
      const attempts = attempt + 1;
      const canRetry = attempt < this.maxRetries;
      // One more millisecond than is left, so that the clock has passed the deadline on abort.
      const limitMs = Math.min(
        this.timeoutMs > 0 ? this.timeoutMs : Infinity,
        deadline ? Math.max(0, Math.ceil(deadline.at - Date.now())) + 1 : Infinity,
      );
      const signal =
        limitMs <= MAX_TIMER_MS && typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
          ? AbortSignal.timeout(limitMs)
          : undefined;
      const timedOut = (err: unknown) => {
        const name = (err as { name?: string } | null)?.name;
        return name === "TimeoutError" || (name === "AbortError" && Boolean(signal?.aborted));
      };

      let res: Response;
      try {
        res = await fetchKeepingBody(url, signal ? { ...init, signal } : init);
      } catch (err) {
        if (deadline && Date.now() >= deadline.at) throw deadline.error();
        const isTimeout = timedOut(err);
        // A POST is retried only when it certainly never left this machine.
        const unsent = !isTimeout && isPreSendFailure(err);
        if (canRetry && (idempotent || unsent)) {
          repeated ||= !unsent;
          await pause(backoffMs(attempt));
          continue;
        }
        if (isTimeout) throw this.timeoutError();
        throw new PixelhookConnectionError(
          `Could not connect to Pixelhook: ${err instanceof Error ? err.message : String(err)}`,
          { phase: "request", attempts, cause: err },
        );
      }

      let data: R;
      try {
        data = await read(res);
      } catch (err) {
        if (deadline && Date.now() >= deadline.at) throw deadline.error();
        if (canRetry && idempotent) {
          repeated = true;
          await pause(backoffMs(attempt));
          continue;
        }
        if (timedOut(err) || isTimeoutError(err)) throw this.timeoutError();
        throw new PixelhookConnectionError(
          `The connection to Pixelhook broke while reading the response: ${
            err instanceof Error ? err.message : String(err)
          }`,
          { phase: "response", attempts, cause: err },
        );
      }

      if (!res.ok && canRetry) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        const retryable = idempotent
          ? RETRY_STATUSES_IDEMPOTENT.has(res.status) ||
            // IDEMPOTENCY_KEY_IN_USE: the first attempt is still running; its response follows.
            (hasIdempotencyKey && res.status === 409 && retryAfter !== null)
          : res.status === 429 || (res.status === 503 && retryAfter !== null);
        if (retryable) {
          // A 429 was refused before it did anything.
          repeated ||= res.status !== 429;
          await pause(retryAfter ?? backoffMs(attempt));
          continue;
        }
      }
      return { res, data, repeated };
    }
  }

  private async request<T = Record<string, unknown>>(
    path: string,
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE" = "GET",
    body?: unknown,
    {
      idempotencyKey,
      deadline,
      gone,
    }: {
      idempotencyKey?: string;
      deadline?: WaitDeadline;
      /** The result when an earlier attempt of this call already deleted the item. */
      gone?: T;
    } = {},
  ): Promise<T> {
    assertPathSegments(path);
    // Read as text first so non-JSON bodies (e.g. a proxy's HTML 502 page or an
    // empty 204) surface as a PixelhookError instead of a raw SyntaxError.
    const {
      res,
      data: text,
      repeated,
    } = await this.send(
      `${this.baseUrl}${path}`,
      {
        method,
        headers: {
          "Content-Type": "application/json",
          ...this.baseHeaders(),
          ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      },
      (r) => r.text(),
      { hasIdempotencyKey: Boolean(idempotencyKey), deadline },
    );
    let data: ({ error?: { message?: string; code?: string } } & T) | null = null;
    let parsed = !text;
    if (text) {
      try {
        data = JSON.parse(text);
        parsed = true;
      } catch {
        data = null;
      }
    }

    if (!res.ok) {
      const error = data && typeof data === "object" ? data.error : undefined;
      // Only the API's own 404: a proxy also answers 404 while the API restarts.
      if (gone && repeated && res.status === 404 && error?.code?.endsWith("NOT_FOUND")) return gone;
      throw new PixelhookError(
        (typeof error === "object" && error?.message) || `Pixelhook API error (${res.status})`,
        res.status,
        typeof error === "object" ? error?.code : undefined,
        data ?? undefined,
      );
    }

    if (!parsed) {
      throw new PixelhookError(
        `Pixelhook API returned a non-JSON response (${res.status})`,
        res.status,
      );
    }

    return (data ?? {}) as T;
  }

  /** POST a job submission with an `Idempotency-Key` (the caller's, or a new UUID for this call). */
  private submitJob<T>(path: string, body: unknown, options: SubmitOptions = {}): Promise<T> {
    const idempotencyKey = options.idempotencyKey ?? generateIdempotencyKey();
    return this.request<T>(path, "POST", body, { idempotencyKey });
  }

  // --- Captures & Artifacts ---

  /**
   * Poll `path` until `pick` returns a final status. Rejects with `PixelhookError` code
   * `JOB_TIMEOUT` (status 0) after `timeoutMs`. With `timeoutMs: 0` it polls once.
   */
  private async waitFor<T>(
    path: string,
    pick: (body: T) => string | undefined,
    { timeoutMs = DEFAULT_WAIT_TIMEOUT_MS, intervalMs = 1000 }: WaitOptions = {},
  ): Promise<T> {
    const deadline: WaitDeadline = {
      at: Date.now() + timeoutMs,
      error: () =>
        new PixelhookError(`Job still running after ${timeoutMs}ms: ${path}`, 0, "JOB_TIMEOUT"),
    };
    let delay = Math.max(50, intervalMs);
    for (;;) {
      const body = await this.request<T>(path, "GET", undefined, {
        deadline: timeoutMs > 0 ? deadline : undefined,
      });
      const status = pick(body);
      if (status && TERMINAL_STATUSES.has(status)) return body;
      if (Date.now() + delay > deadline.at) throw deadline.error();
      await sleep(delay);
      delay = Math.min(delay * 1.5, 5000);
    }
  }

  // --- Captures & Artifacts ---

  /**
   * Submit a capture job. Resolves with the 202 body (`id`, `statusUrl`); poll with
   * {@link getCapture} / {@link waitForCapture} or receive the result at `webhookUrl`.
   * Zero-retention captures need `webhookUrl` or `byosUploadUrl`.
   */
  submitCapture(options: CaptureOptions, submit: SubmitOptions = {}): Promise<JobAccepted> {
    return this.submitJob<JobAccepted>("/api/v1/captures", options, submit);
  }

  /**
   * Submit a capture and wait until it finishes. Resolves with the stored capture record;
   * download files with {@link downloadArtifact}. A capture that ran but did not complete rejects
   * with a `PixelhookError` (status 422, `code` = the capture's `errorCode`, `body` = the record).
   */
  async capture(options: CaptureOptions, wait: WaitOptions = {}): Promise<CaptureRecord> {
    const accepted = await this.submitCapture(options, wait);
    return this.waitForCapture(accepted.id, wait);
  }

  /** Poll a capture until it finishes; same result and errors as {@link capture}. */
  async waitForCapture(captureId: string, wait: WaitOptions = {}): Promise<CaptureRecord> {
    const { capture } = await this.waitFor<GetCaptureResponse>(
      `/api/v1/captures/${encodeURIComponent(captureId)}`,
      (b) => b.capture?.status,
      wait,
    );
    if (capture.status !== "completed") {
      const record = capture as CaptureRecord & JobStatus;
      const code = record.errorCode ?? record.error?.code ?? "CAPTURE_FAILED";
      const message = record.errorMessage ?? record.error?.message ?? `Capture ${capture.status}`;
      throw new PixelhookError(message, 422, code, capture);
    }
    return capture as CaptureRecord;
  }

  captureBatch(
    options: BatchCaptureOptions,
    submit: SubmitOptions = {},
  ): Promise<BatchCaptureResponse> {
    return this.submitJob<BatchCaptureResponse>("/api/v1/captures/batch", options, submit);
  }

  getBatch(batchId: string): Promise<{ batch: Record<string, unknown> }> {
    return this.request(`/api/v1/captures/batch/${encodeURIComponent(batchId)}`, "GET");
  }

  /**
   * One page of the project's captures, newest first. Pass `nextCursor` back as `cursor` for the
   * next page; or iterate every capture with {@link iterateCaptures}.
   */
  async listCaptures({
    limit = 25,
    projectId,
    status,
    cursor,
  }: ListCapturesOptions = {}): Promise<ListCapturesResponse> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (projectId) params.set("projectId", projectId);
    if (Array.isArray(status) && !String(status)) {
      throw new TypeError("status must not be an empty list: leave it out to list every capture");
    }
    if (status) params.set("status", String(status));
    if (cursor) params.set("cursor", cursor);
    return this.request(`/api/v1/captures?${params.toString()}`, "GET");
  }

  /**
   * Every capture of the project, newest first, fetched page by page. The loop can delete the
   * captures it gets: the next page is requested before the last capture of a page is handed out,
   * because the cursor is that capture's id and the API refuses the id of a deleted capture. If
   * something else deletes that capture first, the iteration still rejects with `INVALID_CURSOR`.
   */
  async *iterateCaptures({
    limit = 100,
    projectId,
    status,
  }: Omit<ListCapturesOptions, "cursor"> = {}): AsyncGenerator<Record<string, unknown>> {
    const fetchPage = (cursor?: string) => this.listCaptures({ limit, projectId, status, cursor });
    let page: ListCapturesResponse | null = await fetchPage();
    while (page) {
      const { captures, nextCursor }: ListCapturesResponse = page;
      yield* captures.slice(0, -1);
      page = nextCursor ? await fetchPage(nextCursor) : null;
      yield* captures.slice(-1);
    }
  }

  /**
   * One capture: its job status while queued or running, then the stored record. Binary outputs
   * are fetched with {@link downloadArtifact}.
   */
  getCapture(captureId: string): Promise<GetCaptureResponse> {
    return this.request(`/api/v1/captures/${encodeURIComponent(captureId)}`, "GET");
  }

  /**
   * Download a stored artifact: the image by default, or `kind` (`pdf`, `video`, `html`,
   * `mhtml`).
   */
  async downloadArtifact(captureId: string, kind?: ArtifactKind): Promise<Uint8Array> {
    const qs = kind ? `?kind=${encodeURIComponent(kind)}` : "";
    return this.downloadBinary(
      `/api/v1/captures/${encodeURIComponent(captureId)}/artifact${qs}`,
      "artifact",
    );
  }

  /**
   * Cancel a queued or running capture and refund its credits. It ends with status `failed` and
   * `errorCode` `CANCELLED`. A capture that has finished rejects with 409 `CAPTURE_FINISHED`.
   */
  cancelCapture(captureId: string): Promise<{ capture: JobStatus }> {
    return this.request(`/api/v1/captures/${encodeURIComponent(captureId)}/cancel`, "POST");
  }

  /** Delete a capture and its stored artifacts. */
  deleteCapture(captureId: string): Promise<DeleteCaptureResponse> {
    return this.request(`/api/v1/captures/${encodeURIComponent(captureId)}`, "DELETE", undefined, {
      gone: { ok: true, deletedCaptureId: captureId },
    });
  }

  /** GET a binary body; errors keep the API's error code and message when the body is JSON. */
  private async downloadBinary(path: string, what: string): Promise<Uint8Array> {
    assertPathSegments(path);
    const { res, data } = await this.send(
      `${this.baseUrl}${path}`,
      { method: "GET", headers: this.baseHeaders() },
      async (r) => {
        if (r.ok) return { bytes: new Uint8Array(await r.arrayBuffer()), error: undefined };
        const text = await r.text();
        let error: { code?: string; message?: string } | undefined;
        try {
          error = (JSON.parse(text) as { error?: { code?: string; message?: string } }).error;
        } catch {
          error = undefined;
        }
        return { bytes: null, error };
      },
    );
    if (!res.ok || !data.bytes) {
      throw new PixelhookError(
        data.error?.message || `Failed to download ${what} (${res.status})`,
        res.status,
        data.error?.code,
      );
    }
    return data.bytes;
  }

  translateInstruction(instruction: string): Promise<TranslateResult> {
    return this.request("/api/v1/captures/translate", "POST", { instruction });
  }

  // --- Signed Render URLs ---

  /** Ask the API to sign a render URL (v1). Needs a network round trip; see {@link createSignedRenderUrl}. */
  signRenderUrl(options: SignRenderUrlOptions): Promise<SignRenderUrlResponse> {
    return this.request<SignRenderUrlResponse>("/api/v1/render/sign", "POST", options);
  }

  /**
   * Sign a render URL (v2) locally with the `renderSigningKey` passed to the constructor: no
   * network request. `projectId` defaults to `renderSigningKey.projectId`. The URL points at this
   * client's `baseUrl`. Server-side only: see {@link createSignedRenderUrl}.
   */
  createSignedRenderUrl(
    options: LocalSignedRenderUrlOptions & { projectId?: string },
  ): Promise<LocalSignedRenderUrl> {
    const key = this.renderSigningKey;
    if (!key) {
      return Promise.reject(
        new Error("createSignedRenderUrl needs a renderSigningKey in the PixelhookClient config"),
      );
    }
    const { projectId = key.projectId, ...rest } = options;
    if (!projectId) {
      return Promise.reject(
        new Error("createSignedRenderUrl needs a projectId (in the options or renderSigningKey)"),
      );
    }
    return createSignedRenderUrl(rest, {
      projectId,
      keyId: key.keyId,
      signingSecret: key.secret,
      baseUrl: this.baseUrl,
    });
  }

  // --- Capture Flows & Runs ---

  listFlows(projectId?: string): Promise<{ flows: Array<Record<string, unknown>> }> {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    return this.request(`/api/v1/flows${qs}`, "GET");
  }

  createFlow(options: CreateFlowOptions): Promise<{ flow: Record<string, unknown> }> {
    return this.request("/api/v1/flows", "POST", options);
  }

  updateFlow(flowId: string, patch: UpdateFlowOptions): Promise<{ flow: Record<string, unknown> }> {
    return this.request(`/api/v1/flows/${encodeURIComponent(flowId)}`, "PATCH", patch);
  }

  /**
   * Pause a flow without deleting it. A paused flow (`enabled: false`) does not run on its
   * schedule, and `startFlowRun` / `runFlow` fail with `409 FLOW_PAUSED` until it is resumed. A run
   * already in progress finishes. The flow's `pausedBy` is `"user"`, or `"failures"` when Pixelhook
   * paused it after 5 failed runs in a row (`pausedReason` says why).
   */
  pauseFlow(flowId: string): Promise<{ flow: Record<string, unknown> }> {
    return this.request(`/api/v1/flows/${encodeURIComponent(flowId)}/pause`, "POST");
  }

  /**
   * Resume a paused flow. Its schedule is checked against the plan again and the next run is set
   * from now. A resume does not reset `consecutiveFailures`: a flow paused for failures that fails
   * again is paused again, until an edit of what it captures resets the count.
   */
  resumeFlow(flowId: string): Promise<{ flow: Record<string, unknown> }> {
    return this.request(`/api/v1/flows/${encodeURIComponent(flowId)}/resume`, "POST");
  }

  deleteFlow(flowId: string): Promise<DeleteFlowResponse> {
    return this.request(`/api/v1/flows/${encodeURIComponent(flowId)}`, "DELETE", undefined, {
      gone: { ok: true, deletedFlowId: flowId },
    });
  }

  /** Start a flow run. Resolves with the 202 body (`id` is the run id). */
  startFlowRun(flowId: string, submit: SubmitOptions = {}): Promise<JobAccepted> {
    return this.submitJob<JobAccepted>(
      `/api/v1/flows/${encodeURIComponent(flowId)}/run`,
      undefined,
      submit,
    );
  }

  /** One flow run, and its captures once it has finished. */
  getFlowRun(
    flowId: string,
    runId: string,
  ): Promise<{ run: FlowRun; captures: Array<Record<string, unknown>> }> {
    return this.request(
      `/api/v1/flows/${encodeURIComponent(flowId)}/runs/${encodeURIComponent(runId)}`,
      "GET",
    );
  }

  /**
   * Ask a queued or running flow run to stop, which takes a moment: poll {@link getFlowRun}. The run
   * ends with status `failed` and sends no alerts. Pages captured before it stopped are kept and
   * charged. A run that has finished rejects with 409 `RUN_FINISHED`.
   */
  cancelFlowRun(flowId: string, runId: string): Promise<{ id: string; statusUrl: string }> {
    return this.request(
      `/api/v1/flows/${encodeURIComponent(flowId)}/runs/${encodeURIComponent(runId)}/cancel`,
      "POST",
    );
  }

  /**
   * Run a flow and wait until the run finishes (`completed`, `failed` or `blocked`). A failed run
   * resolves normally: check `run.status`.
   */
  async runFlow(
    flowId: string,
    wait: WaitOptions = {},
  ): Promise<{ run: FlowRun; captures: Array<Record<string, unknown>> }> {
    const accepted = await this.startFlowRun(flowId, wait);
    return this.waitFor(
      `/api/v1/flows/${encodeURIComponent(flowId)}/runs/${encodeURIComponent(accepted.id)}`,
      (b: { run: FlowRun; captures: Array<Record<string, unknown>> }) => b.run?.status,
      wait,
    );
  }

  getFlowRuns(flowId: string): Promise<{
    runs: Array<Record<string, unknown>>;
    captures: Array<Record<string, unknown>>;
    metrics: Record<string, number>;
  }> {
    return this.request(`/api/v1/flows/${encodeURIComponent(flowId)}/runs`, "GET");
  }

  /**
   * The visual diff image (PNG) of a flow run against the previous run. A run records one when the
   * flow has an enabled change rule (`visual_change`, `content_change` or `selector_text`) and
   * captured an image format. Rejects with `PixelhookError` status 404, code `NO_DIFF`, when the
   * run recorded no diff (the first run only starts the baseline, or no pixel changed).
   */
  getRunDiff(flowId: string, runId: string): Promise<Uint8Array> {
    return this.downloadBinary(
      `/api/v1/flows/${encodeURIComponent(flowId)}/runs/${encodeURIComponent(runId)}/diff`,
      "run diff",
    );
  }

  /**
   * The project's alert routes (Slack channels, Linear teams, webhooks), newest first. Pass their
   * ids as a flow's `alertRouteIds`. Routes are set up in the dashboard.
   */
  async listAlertRoutes(projectId: string): Promise<AlertRoute[]> {
    const res = await this.request<{ integrations: AlertRoute[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/integrations`,
      "GET",
    );
    return res.integrations;
  }

  /** Alerts raised by the flow's rules, newest first (`limit` 1-200, default 50). */
  getFlowAlerts(
    flowId: string,
    options: { limit?: number } = {},
  ): Promise<{ alerts: FlowAlert[] }> {
    const qs =
      options.limit !== undefined ? `?limit=${encodeURIComponent(String(options.limit))}` : "";
    return this.request(`/api/v1/flows/${encodeURIComponent(flowId)}/alerts${qs}`, "GET");
  }

  /**
   * List flow runs and standalone captures of a project, newest first. Filters are applied by the
   * server; page with `limit` (default 50, max 200) and `offset` until `offset >= total`.
   */
  listRuns(options: ListRunsOptions): Promise<ListRunsResponse> {
    const params = new URLSearchParams({ projectId: options.projectId });
    if (options.status) params.set("status", options.status);
    if (options.flowId) params.set("flowId", options.flowId);
    if (options.search) params.set("search", options.search);
    if (options.limit !== undefined) params.set("limit", String(options.limit));
    if (options.offset !== undefined) params.set("offset", String(options.offset));
    return this.request(`/api/v1/runs?${params.toString()}`, "GET");
  }

  // --- Audits & Comparisons ---

  /** Submit a website audit job (`submitAudit({ url, ...options }, submit?)`). Resolves with the 202 body. */
  submitAudit(options: AuditOptions, submit: SubmitOptions = {}): Promise<JobAccepted> {
    assertOptionsObject("submitAudit", options);
    return this.submitJob<JobAccepted>("/api/v1/audits", { ...options }, submit);
  }

  /** One audit: its job status while queued or running, then the stored report. */
  getAudit(auditId: string): Promise<{ audit: AuditReport | JobStatus }> {
    return this.request(`/api/v1/audits/${encodeURIComponent(auditId)}`, "GET");
  }

  /**
   * Run a website audit (`audit({ url, ...options }, wait?)`) and wait for the report. A failed
   * audit rejects with `PixelhookError`.
   */
  async audit(options: AuditOptions, wait: WaitOptions = {}): Promise<AuditReport> {
    assertOptionsObject("audit", options);
    const accepted = await this.submitJob<JobAccepted>("/api/v1/audits", { ...options }, wait);
    const { audit } = await this.waitFor<{ audit: AuditReport | JobStatus }>(
      `/api/v1/audits/${encodeURIComponent(accepted.id)}`,
      (b) => b.audit?.status,
      wait,
    );
    if (audit.status !== "completed") {
      const err = (audit as JobStatus).error;
      throw new PixelhookError(
        err?.message ?? "Audit failed",
        422,
        err?.code ?? "AUDIT_FAILED",
        audit,
      );
    }
    return audit as AuditReport;
  }

  /**
   * Stored audits of a project, newest first (at most 100). `projectId` defaults to the API key's
   * project.
   */
  listAudits(projectId?: string): Promise<{ audits: AuditSummary[] }> {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    return this.request(`/api/v1/audits${qs}`, "GET");
  }

  deleteAudit(auditId: string): Promise<DeleteAuditResponse> {
    return this.request(`/api/v1/audits/${encodeURIComponent(auditId)}`, "DELETE", undefined, {
      gone: { ok: true, deletedAuditId: auditId },
    });
  }

  /**
   * Submit a viewport comparison job (`submitComparison({ url, profiles?, ...options }, submit?)`).
   * Resolves with the 202 body.
   */
  submitComparison(options: CompareOptions, submit: SubmitOptions = {}): Promise<JobAccepted> {
    return this.submitJob<JobAccepted>("/api/v1/comparisons", compareBody(options), submit);
  }

  /** One comparison: its job status while queued or running, then the stored results. */
  getComparison(comparisonId: string): Promise<{
    comparison: ComparisonResult | JobStatus;
    result?: ComparisonResult;
  }> {
    return this.request(`/api/v1/comparisons/${encodeURIComponent(comparisonId)}`, "GET");
  }

  /**
   * Compare a URL across 2-4 device profiles (`compare({ url, profiles?, ...options }, wait?)`)
   * and wait for the results. A zero-retention comparison stores nothing: use
   * {@link submitComparison} with `webhookUrl` instead.
   */
  async compare(options: CompareOptions, wait: WaitOptions = {}): Promise<ComparisonResult> {
    const request = compareBody(options);
    const accepted = await this.submitJob<JobAccepted>("/api/v1/comparisons", request, wait);
    const body = await this.waitFor<{
      comparison: ComparisonResult | JobStatus;
      result?: ComparisonResult;
    }>(`/api/v1/comparisons/${encodeURIComponent(accepted.id)}`, (b) => b.comparison?.status, wait);
    if (body.result) return body.result;
    if (body.comparison.status !== "completed" || !("results" in body.comparison)) {
      const err = (body.comparison as JobStatus).error;
      throw new PixelhookError(
        err?.message ??
          "Comparison did not return results (zero-retention results go to webhookUrl)",
        422,
        err?.code ?? "COMPARISON_FAILED",
        body.comparison,
      );
    }
    return body.comparison;
  }

  /**
   * Stored comparisons of a project, newest first (at most 100). `projectId` defaults to the API
   * key's project.
   */
  listComparisons(projectId?: string): Promise<{ comparisons: ComparisonSummary[] }> {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    return this.request(`/api/v1/comparisons${qs}`, "GET");
  }

  deleteComparison(comparisonId: string): Promise<DeleteComparisonResponse> {
    return this.request(
      `/api/v1/comparisons/${encodeURIComponent(comparisonId)}`,
      "DELETE",
      undefined,
      {
        gone: { ok: true, deletedComparisonId: comparisonId },
      },
    );
  }

  // --- Capture presets ---

  /** The project's capture presets, oldest first. `projectId` defaults to the API key's project. */
  listPresets(projectId?: string): Promise<{ presets: CapturePreset[] }> {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    return this.request(`/api/v1/presets${qs}`, "GET");
  }

  /**
   * Save a named set of capture options (at most 20 per project). Use it with
   * `capture({ url, preset: "<id or name>" })`.
   */
  createPreset(options: CreatePresetOptions): Promise<{ preset: CapturePreset }> {
    return this.request("/api/v1/presets", "POST", options);
  }

  getPreset(presetId: string): Promise<{ preset: CapturePreset }> {
    return this.request(`/api/v1/presets/${encodeURIComponent(presetId)}`, "GET");
  }

  /** Rename a preset, change its description or replace its options. */
  updatePreset(presetId: string, patch: UpdatePresetOptions): Promise<{ preset: CapturePreset }> {
    return this.request(`/api/v1/presets/${encodeURIComponent(presetId)}`, "PATCH", patch);
  }

  deletePreset(presetId: string): Promise<DeletePresetResponse> {
    return this.request(`/api/v1/presets/${encodeURIComponent(presetId)}`, "DELETE", undefined, {
      gone: { ok: true, deletedPresetId: presetId },
    });
  }

  // --- Visual Reviews ---

  /**
   * The newest Visual Reviews build of each branch, newest first. Builds are uploaded from GitHub
   * Actions, and only a signed-in person can approve changes: an API key can read and cancel.
   */
  listVisualReviewBuilds(projectId: string): Promise<{ builds: VisualReviewBuild[] }> {
    return this.request(
      `/api/v1/visual-reviews/builds?projectId=${encodeURIComponent(projectId)}`,
      "GET",
    );
  }

  /** A build and its screenshots, with the decisions and notes of reviewers. */
  getVisualReviewBuild(buildId: string): Promise<VisualReviewDetails> {
    return this.request(`/api/v1/visual-reviews/builds/${encodeURIComponent(buildId)}`, "GET");
  }

  /** Cancel a build that has not finished. A finished one rejects with a 409. */
  cancelVisualReviewBuild(buildId: string): Promise<VisualReviewDetails> {
    return this.request(
      `/api/v1/visual-reviews/builds/${encodeURIComponent(buildId)}/cancel`,
      "POST",
    );
  }

  /** The PNG of a screenshot, or with `"diff"` the image of what changed. */
  downloadVisualReviewImage(
    snapshotId: string,
    kind: "image" | "diff" = "image",
  ): Promise<Uint8Array> {
    return this.downloadBinary(
      `/api/v1/visual-reviews/snapshots/${encodeURIComponent(snapshotId)}/${kind}`,
      "image",
    );
  }

  // --- Webhook signing ---

  /**
   * The project's webhook signing secret, used for webhooks sent without their own
   * `webhookSecret`. Needs a project admin's dashboard session token (`sess_...`) as `apiKey`: API
   * keys get 403 `FORBIDDEN_ADMIN_ACTION`.
   */
  getWebhookSigningSecret(projectId: string): Promise<WebhookSigningSecret> {
    return this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/webhook-signing-secret`,
      "GET",
    );
  }

  /**
   * Rotate the project's webhook signing secret. The old secret stops working at once. Needs a
   * project admin's session token, like {@link getWebhookSigningSecret}.
   */
  rotateWebhookSigningSecret(projectId: string): Promise<WebhookSigningSecret> {
    return this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/webhook-signing-secret/rotate`,
      "POST",
    );
  }

  /** Live capability metadata (`GET /api/v1/capabilities`; no API key needed). */
  capabilities(): Promise<Capabilities> {
    return this.request("/api/v1/capabilities", "GET");
  }
}

// Compile-only check (`npm run typecheck`): the README examples must typecheck against the SDK's
// public types without casts. This file is never executed.
import {
  PixelhookClient,
  PixelhookConnectionError,
  PixelhookError,
  createSignedRenderUrl,
  verifyWebhook,
  verifyWebhookSignature,
  type CaptureRecord,
  type DetailedExtractResult,
  type JobAccepted,
  type ListRunsResponse,
  type AlertRouteWebhookPayload,
  type WebhookPayload,
} from "../src/index";

export async function readmeExamples(apiKey: string, rawBody: string, headers: Headers) {
  const client = new PixelhookClient({ apiKey, timeoutMs: 30_000, maxRetries: 2 });

  // Quickstart
  const result = await client.capture({
    url: "https://example.com",
    formats: ["avif", "markdown"],
    resizeWidth: 1280,
    fullPage: true,
  });
  const title: string | null | undefined = result.pageTitle;
  const markdown: string | undefined = result.extractedJson?.markdown;
  const typed: CaptureRecord = result;
  const image: Uint8Array = await client.downloadArtifact(result.id);

  // Managed proxy, stealth and diagnostics.
  const de = await client.capture({
    url: "https://shop.example.com",
    formats: ["png"],
    proxyMode: "always",
    proxyCountry: "de",
    stealth: "auto",
  });
  const summary: string | null | undefined = de.diagnostics?.summary;
  const cleared: boolean | undefined = de.diagnostics?.stealth?.challengeCleared;
  const proxyBytes: number | null | undefined = de.diagnostics?.network?.proxyBytes;
  const warningsList: string[] | undefined = de.diagnostics?.warnings;
  const caps = await client.capabilities();
  const proxyAvailable: boolean | undefined = caps.managedProxy?.available;
  void [summary, cleared, proxyBytes, warningsList, proxyAvailable];

  // Natural-language captures.
  const { config, method, warnings, estimatedCredits } = await client.translateInstruction(
    "full-page dark mode screenshot of https://stripe.com/pricing on an iPhone",
  );
  const translated: "heuristic" | "llm" = method;
  const shot = await client.capture({ url: "https://stripe.com/pricing", ...config });
  const location: string | undefined = shot.byosDelivery?.location;
  void [translated, warnings, estimatedCredits, location];

  // Idempotency keys (Retries).
  await client.submitCapture({ url: "https://example.com" }, { idempotencyKey: "invoice-1042" });
  await client.capture({ url: "https://example.com" }, { idempotencyKey: "invoice-1042-png" });

  // Submit without waiting.
  const job: JobAccepted = await client.submitCapture({
    url: "https://example.com",
    formats: ["png"],
  });
  const { capture: current } = await client.getCapture(job.id);
  const jobId: string = job.id;
  const currentStatus: string = current.status;

  // Signed render URL with the server default expiry.
  const { signedUrl, htmlEmbed } = await client.signRenderUrl({
    url: "https://pixelhook.dev",
    format: "avif",
    resizeWidth: 1200,
    cacheTtl: 86400,
    redaction: { emails: true, ssn: true },
  });

  // Paging through runs.
  let offset = 0;
  let page: ListRunsResponse;
  do {
    page = await client.listRuns({ projectId: "proj_1", status: "failed", limit: 100, offset });
    offset += page.runs.length;
  } while (page.runs.length > 0 && offset < page.total);

  const cmp = await client.compare({
    url: "https://example.com",
    profiles: ["desktop", "pixel_8"],
  });
  const parity: number = cmp.results[0].contentParityPct;
  const cmpObject = await client.compare(
    { url: "https://example.com", profiles: ["desktop", "pixel_8"] },
    { timeoutMs: 120_000 },
  );
  const report = await client.audit({ url: "https://example.com" });
  const reportWithWait = await client.audit({ url: "https://example.com" }, { timeoutMs: 120_000 });
  const auditJob = await client.submitAudit(
    { url: "https://example.com" },
    { idempotencyKey: "k" },
  );
  const cmpJob = await client.submitComparison({
    url: "https://example.com",
    webhookUrl: "https://h",
  });
  void [cmpObject, report, reportWithWait, auditJob, cmpJob];

  const { preset } = await client.createPreset({
    name: "Mobile dark",
    options: {
      deviceProfile: "iphone_15_pro",
      colorScheme: "dark",
      fullPage: true,
      formats: ["png"],
    },
  });
  await client.capture({ url: "https://example.com", preset: "Mobile dark" });
  await client.captureBatch({ urls: ["https://a.example"], preset: preset.id });
  const { presets } = await client.listPresets();
  const presetName: string = presets[0].name;
  await client.updatePreset(preset.id, { options: { deviceProfile: "pixel_8" } });
  const deletedPreset: string = (await client.deletePreset(preset.id)).deletedPresetId;
  void [presetName, deletedPreset];
  // @ts-expect-error presets cannot hold secrets such as headers
  await client.createPreset({ name: "x", options: { headers: { a: "b" } } });
  const paused: Record<string, unknown> = (await client.pauseFlow("flow_1")).flow;
  await client.resumeFlow(String(paused.id));
  const deleted: string = (await client.deleteFlow("flow_1")).deletedFlowId;
  const routes = await client.listAlertRoutes("proj_123");
  const { flow: alertedFlow } = await client.createFlow({
    projectId: "proj_123",
    name: "Checkout",
    mode: "interactive",
    startUrl: "https://shop.example.com",
    steps: [{ type: "capture", label: "Cart" }],
    alertRules: [{ type: "downtime" }, { type: "visual_change", thresholdPct: 2 }],
    alertEmails: ["oncall@example.com"],
    alertRouteIds: routes.map((route) => route.id),
    captureOptions: {
      goal: "Buy one item as a guest",
      waitForSelector: "#cart",
      hideSelectors: [".chat-widget"],
    },
  });
  await client.updateFlow(String(alertedFlow.id), { enabled: false });
  await client.createFlow({
    projectId: "proj_123",
    name: "Pricing (DE)",
    mode: "single_page",
    startUrl: "https://shop.example.com/pricing",
    schedule: "daily",
    scheduleTimeOfDay: "09:30",
    scheduleTimezone: "America/New_York",
    captureOptions: { proxyMode: "always", proxyCountry: "de", stealth: "auto" },
  });
  await client.updateFlow(String(alertedFlow.id), {
    mode: "interactive",
    captureOptions: { videoDurationMs: null, scrollVideo: null },
  });
  const { alerts } = await client.getFlowAlerts(String(alertedFlow.id), { limit: 20 });
  void [deleted, alerts];
  const diffPng: Uint8Array = await client.getRunDiff("flow_1", "run_123");
  const { audits } = await client.listAudits("proj_123");
  const { comparisons } = await client.listComparisons("proj_123");
  const deletedAudit: string = (await client.deleteAudit(audits[0].id)).deletedAuditId;
  const deletedCmp: string = (await client.deleteComparison(comparisons[0].id)).deletedComparisonId;
  const deletedCapture: string = (await client.deleteCapture("cap_123")).deletedCaptureId;
  const { signingSecret } = await client.getWebhookSigningSecret("proj_123");
  const rotated: string = (await client.rotateWebhookSigningSecret("proj_123")).signingSecret;
  void [diffPng, deletedAudit, deletedCmp, deletedCapture, signingSecret, rotated];

  await client.capture({
    url: "https://example.com",
    redaction: {
      emails: true,
      ssn: true,
      tokens: true,
      customRegex: "ORD-\\d+",
      failOnError: true,
    },
  });

  const okExplicit: boolean = await verifyWebhookSignature(
    rawBody,
    headers.get("x-pixelhook-signature-v2"),
    headers.get("x-pixelhook-timestamp"),
    "s",
    { toleranceSeconds: 300 },
  );
  const okV2: boolean = await verifyWebhook(rawBody, headers, "s", { toleranceSeconds: 300 });

  // Capture options.
  const rich = await client.capture({
    url: "https://shop.example.com/pricing",
    formats: ["webp", "metadata", "json"],
    failOn4xx: true,
    failOn5xx: true,
    failIfSelectorPresent: "#captcha",
    failIfContentContains: ["Access denied"],
    blockResources: ["media", "font"],
    blockUrls: ["*googletagmanager.com*"],
    waitUntil: "load",
    waitForSelectorHidden: ".spinner",
    bestAttempt: true,
    disableAnimations: true,
    clickAccept: true,
    hideSelectors: [".chat-widget"],
    watermark: { text: "PREVIEW", position: "bottom-right", opacity: 0.4 },
    extractSelectors: { price: ".price" },
    extractMode: "detailed",
  });
  const warnings2: string[] | undefined = rich.diagnosticsJson?.warnings;
  const meta = rich.extractedJson?.metadata;
  const httpStatus: number | null | undefined = meta?.httpStatus;
  const ogImage: string | undefined = meta?.openGraph?.["og:image"];
  const fontCount: number | undefined = meta?.fonts?.length;
  const prices = rich.extractedJson?.json as DetailedExtractResult | undefined;
  const bbox = prices?.price[0]?.bbox;
  const archive = await client.capture({ url: "https://example.com", formats: ["mhtml"] });
  const mhtml: Uint8Array = await client.downloadArtifact(archive.id, "mhtml");
  const checked = await client.capture({ url: "https://example.com", formats: ["accessibility"] });
  const worst: string | undefined =
    checked.extractedJson?.accessibility?.violations[0]?.nodes[0]?.selector;
  await client.capture({
    url: "https://intranet.example.com/report",
    httpAuth: { username: "reporter", password: "pw" },
    proxy: { server: "http://proxy.example.com:3128", username: "u", password: "p" },
  });
  await client.captureBatch({
    urls: ["https://a.com"],
    byosUploadUrls: ["https://bucket/a"],
    webhookSecret: "s",
    failOn4xx: true,
    waitUntil: "domcontentloaded",
  });
  void [warnings2, httpStatus, ogImage, fontCount, bbox, mhtml, worst];

  // Recorded flow steps, status filter and cancel.
  await client.updateFlow("flow_1", {
    steps: [
      {
        type: "hover",
        selector: "#menu",
        intent: "Open the menu",
        href: "/a",
        tab: 1,
        frame: "/f",
      },
    ],
  });
  await client.listCaptures({ status: "failed" });
  const { capture: cancelled } = await client.cancelCapture("cap_123");
  const { statusUrl } = await client.cancelFlowRun("flow_123", "run_123");
  void [cancelled.status, statusUrl];

  // Locally signed render URLs.
  const local = await createSignedRenderUrl(
    {
      url: "https://example.com/pricing",
      format: "avif",
      resizeWidth: 1200,
      fullPage: false,
      colorScheme: "light",
      cacheTtl: 86400,
      expiresInSeconds: 7 * 86400,
      redaction: { emails: true },
    },
    { projectId: "proj_123", keyId: "rsk_x", signingSecret: "prs_x" },
  );
  const signer = new PixelhookClient({
    apiKey,
    renderSigningKey: { keyId: "rsk_x", secret: "prs_x", projectId: "proj_123" },
  });
  const { signedUrl: dashboardImage } = await signer.createSignedRenderUrl({
    url: "https://example.com",
  });
  const localExpiry: string = local.expiresAt;
  void [local.htmlEmbed, dashboardImage, localExpiry];

  try {
    await client.capabilities();
  } catch (err) {
    if (err instanceof PixelhookConnectionError) {
      const phase: "request" | "response" = err.phase;
      const attempts: number = err.attempts;
      void [phase, attempts, err.cause];
    } else if (err instanceof PixelhookError && err.code === "TIMEOUT") return null;
  }
  // Webhook payloads
  const event = JSON.parse(rawBody) as WebhookPayload;
  let webhookSummary = "";
  switch (event.event) {
    case "capture.completed":
    case "capture.failed": {
      const shot = event.outputs.image;
      if (shot) webhookSummary = `${event.id}: ${shot.mime} ${shot.base64.length}`;
      const videoMs: number | undefined = event.outputs.video?.durationMs;
      void videoMs;
      break;
    }
    case "batch.completed":
      webhookSummary = `${event.data.completed}/${event.data.total} pages done`;
      break;
  }

  const alertEvent = JSON.parse(rawBody) as AlertRouteWebhookPayload;
  if (alertEvent.eventType === "visual_diff" && alertEvent.runUrl)
    webhookSummary = alertEvent.runUrl;

  return {
    webhookSummary,
    title,
    markdown,
    typed,
    image,
    jobId,
    currentStatus,
    signedUrl,
    htmlEmbed,
    parity,
    deleted,
    okExplicit,
    okV2,
  };
}

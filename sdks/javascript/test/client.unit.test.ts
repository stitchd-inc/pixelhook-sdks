import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { inspect } from "node:util";
import {
  BLOCKABLE_RESOURCE_TYPES,
  MANAGED_PROXY_COUNTRIES,
  CAPTURE_FORMATS,
  PixelhookClient,
  PixelhookConnectionError,
  PixelhookError,
  SDK_VERSION,
  type CaptureRenderOptions,
  type AuditOptions,
  type CompareOptions,
} from "../src/index";

const API_KEY = "ph_live_unit";

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function lastCall(fetchMock: FetchMock): { url: string; init: RequestInit } {
  const call = fetchMock.mock.calls.at(-1);
  if (!call) throw new Error("fetch was not called");
  return { url: String(call[0]), init: call[1] ?? {} };
}

function headersOf(init: RequestInit): Record<string, string> {
  return Object.fromEntries(new Headers(init.headers).entries());
}

let fetchMock: FetchMock;
let client: PixelhookClient;

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ ok: true }));
  vi.stubGlobal("fetch", fetchMock);
  // Retries are covered in client.retry.test.ts; here every response is final.
  client = new PixelhookClient({ apiKey: API_KEY, maxRetries: 0 });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("constructor & base URL handling", () => {
  it("requires an apiKey", () => {
    expect(() => new PixelhookClient({ apiKey: "" })).toThrow(/requires an apiKey/);
    expect(() => new PixelhookClient({ apiKey: " \n" })).toThrow(/requires an apiKey/);
  });

  it("trims whitespace around the apiKey", async () => {
    await new PixelhookClient({ apiKey: " pl_live_abc\r\n" }).capabilities();
    expect(headersOf(lastCall(fetchMock).init).authorization).toBe("Bearer pl_live_abc");
  });

  it.each(["pl_live_SEC\nRET", "pl_live_SEC\0RET", "pl_live_SEC RET", "pl_live_SECRÉT"])(
    "refuses the malformed apiKey %j without quoting it",
    (apiKey) => {
      const create = () => new PixelhookClient({ apiKey });
      expect(create).toThrow(/apiKey contains/);
      expect(create).not.toThrow(/SEC/);
    },
  );

  it("keeps the secrets out of console output and JSON", () => {
    const c = new PixelhookClient({
      apiKey: "pl_live_SECRET",
      renderSigningKey: { keyId: "rsk_1", secret: "prs_SECRET" },
    });
    expect(inspect(c, { depth: 5 })).not.toContain("SECRET");
    expect(JSON.stringify(c)).not.toContain("SECRET");
    expect(JSON.stringify({ ...c })).not.toContain("SECRET");
    expect((c as unknown as { apiKey: string }).apiKey).toBe("pl_live_SECRET");
  });

  it("defaults to https://pixelhook.dev", async () => {
    await client.capabilities();
    expect(lastCall(fetchMock).url).toBe("https://pixelhook.dev/api/v1/capabilities");
  });

  it.each([
    ["https://api.example.com/", "https://api.example.com/api/v1/capabilities"],
    ["https://api.example.com///", "https://api.example.com/api/v1/capabilities"],
    ["https://api.example.com/proxy/", "https://api.example.com/proxy/api/v1/capabilities"],
    ["http://localhost:3000", "http://localhost:3000/api/v1/capabilities"],
    ["http://127.0.0.1:8080/", "http://127.0.0.1:8080/api/v1/capabilities"],
    ["http://[::1]:8080", "http://[::1]:8080/api/v1/capabilities"],
    ["http://LOCALHOST:3000", "http://LOCALHOST:3000/api/v1/capabilities"],
  ])("normalizes baseUrl %s", async (baseUrl, expected) => {
    const c = new PixelhookClient({ apiKey: API_KEY, baseUrl });
    await c.capabilities();
    expect(lastCall(fetchMock).url).toBe(expected);
  });

  it.each(["http://pixelhook.dev", "http://10.0.0.5", "ftp://localhost", "javascript:alert(1)"])(
    "rejects insecure baseUrl %s",
    (baseUrl) => {
      expect(() => new PixelhookClient({ apiKey: API_KEY, baseUrl })).toThrow(/https:\/\//);
    },
  );

  it.each(["pixelhook.dev", "/api", ""])("rejects non-absolute baseUrl %j", (baseUrl) => {
    expect(() => new PixelhookClient({ apiKey: API_KEY, baseUrl })).toThrow(/absolute URL/);
  });
});

describe("request building", () => {
  it("sends Bearer auth and JSON content type on every JSON request", async () => {
    await client.submitCapture({ url: "https://example.com" });
    const { init } = lastCall(fetchMock);
    const { "idempotency-key": idempotencyKey, ...headers } = headersOf(init);
    expect(headers).toEqual({
      authorization: `Bearer ${API_KEY}`,
      "content-type": "application/json",
      "user-agent": `pixelhook-js/${SDK_VERSION}`,
      "x-pixelhook-client": `pixelhook-js/${SDK_VERSION}`,
    });
    // Job submissions also carry a generated Idempotency-Key.
    expect(idempotencyKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("identifies itself with the package.json version", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version: string;
    };
    expect(SDK_VERSION).toBe(pkg.version);
  });

  it("omits the body for GET requests", async () => {
    await client.getCapture("cap_1");
    const { init } = lastCall(fetchMock);
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
  });

  it("passes capture options through verbatim as JSON", async () => {
    const options = {
      url: "https://example.com",
      formats: ["avif", "markdown"] as const,
      resizeWidth: 1280,
      fullPage: true,
      cookies: [{ name: "a", value: "b", sameSite: "Lax" as const }],
      headers: { "X-Test": "1" },
      redaction: { emails: true, maskSelectors: [".secret"], failOnError: true },
    };
    await client.submitCapture({ ...options, formats: [...options.formats] });
    const { url, init } = lastCall(fetchMock);
    expect(url).toBe("https://pixelhook.dev/api/v1/captures");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ ...options, formats: ["avif", "markdown"] });
  });

  it("passes the failure, blocking, wait, page-state and output options through", async () => {
    const options: CaptureRenderOptions = {
      formats: ["webp", "mhtml", "json"],
      extractSelectors: { price: ".price" },
      extractMode: "detailed",
      waitMs: 30_000,
      failOn4xx: true,
      failOn5xx: true,
      failIfSelectorMissing: "#app",
      failIfSelectorPresent: ".captcha",
      failIfContentContains: ["Access denied"],
      failIfContentMissing: ["Pricing"],
      failIfRequestFailed: ["*/api/*"],
      blockUrls: ["*doubleclick.net*"],
      blockResources: [...BLOCKABLE_RESOURCE_TYPES],
      waitUntil: "load",
      waitForFunction: "return window.ready === true",
      waitForSelectorHidden: ".spinner",
      bestAttempt: true,
      reducedMotion: true,
      disableAnimations: true,
      hover: "#menu",
      click: ["#tab-2"],
      clickAccept: true,
      hideSelectors: [".chat"],
      omitBackground: true,
      acceptLanguage: "de-DE",
      httpAuth: { username: "u", password: "p" },
      proxy: { server: "http://proxy.example.com:8080", username: "u", password: "p" },
      stealth: "auto",
      proxyMode: "always",
      proxyCountry: "de",
      fullPageScrollDelayMs: 200,
      fullPageScrollStepPx: 600,
      fullPageMaxHeight: 8000,
      watermark: { text: "DRAFT", position: "tiled", opacity: 0.2, fontSize: 32, color: "#f00" },
    };
    await client.submitCapture({ url: "https://example.com", ...options });
    expect(JSON.parse(String(lastCall(fetchMock).init.body))).toEqual({
      url: "https://example.com",
      ...options,
    });
    await client.captureBatch({
      urls: ["https://a.com"],
      byosUploadUrls: ["https://bucket/a"],
      webhookSecret: "s",
      ...options,
    });
    expect(JSON.parse(String(lastCall(fetchMock).init.body))).toEqual({
      urls: ["https://a.com"],
      byosUploadUrls: ["https://bucket/a"],
      webhookSecret: "s",
      ...options,
    });
  });

  it("exposes the format and resource type lists", () => {
    expect(CAPTURE_FORMATS).toEqual(
      expect.arrayContaining(["webp", "tiff", "gif", "mhtml", "accessibility"]),
    );
    expect(BLOCKABLE_RESOURCE_TYPES).toContain("font");
    expect(MANAGED_PROXY_COUNTRIES).toEqual(expect.arrayContaining(["us", "de", "jp"]));
  });

  it("returns the parsed JSON body", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ capture: { id: "cap_9", pageTitle: "Hi" } }));
    await expect(client.getCapture("cap_9")).resolves.toEqual({
      capture: { id: "cap_9", pageTitle: "Hi" },
    });
  });

  it("returns an empty object for an empty 2xx body (e.g. 204)", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(client.deleteFlow("flow_1")).resolves.toEqual({});
  });
});

describe("endpoint mapping", () => {
  type Case = [
    string,
    (c: PixelhookClient) => Promise<unknown>,
    string,
    string,
    unknown | undefined,
  ];

  const cases: Case[] = [
    [
      "captureBatch",
      (c) => c.captureBatch({ urls: ["https://a.com"], formats: ["png"] }),
      "POST",
      "/api/v1/captures/batch",
      { urls: ["https://a.com"], formats: ["png"] },
    ],
    ["getBatch", (c) => c.getBatch("bat_1"), "GET", "/api/v1/captures/batch/bat_1", undefined],
    ["getCapture", (c) => c.getCapture("cap_1"), "GET", "/api/v1/captures/cap_1", undefined],
    [
      "translateInstruction",
      (c) => c.translateInstruction("full page dark mode"),
      "POST",
      "/api/v1/captures/translate",
      { instruction: "full page dark mode" },
    ],
    [
      "signRenderUrl",
      (c) => c.signRenderUrl({ url: "https://a.com", format: "avif", cacheTtl: 60 }),
      "POST",
      "/api/v1/render/sign",
      { url: "https://a.com", format: "avif", cacheTtl: 60 },
    ],
    ["listFlows (no project)", (c) => c.listFlows(), "GET", "/api/v1/flows", undefined],
    [
      "listFlows (project)",
      (c) => c.listFlows("proj 1&x"),
      "GET",
      "/api/v1/flows?projectId=proj%201%26x",
      undefined,
    ],
    [
      "createFlow",
      (c) => c.createFlow({ name: "Home", mode: "single_page", startUrl: "https://a.com" }),
      "POST",
      "/api/v1/flows",
      { name: "Home", mode: "single_page", startUrl: "https://a.com" },
    ],
    [
      "updateFlow",
      (c) => c.updateFlow("flow_1", { name: "Renamed" }),
      "PATCH",
      "/api/v1/flows/flow_1",
      { name: "Renamed" },
    ],
    ["deleteFlow", (c) => c.deleteFlow("flow_1"), "DELETE", "/api/v1/flows/flow_1", undefined],
    ["pauseFlow", (c) => c.pauseFlow("flow_1"), "POST", "/api/v1/flows/flow_1/pause", undefined],
    ["resumeFlow", (c) => c.resumeFlow("flow_1"), "POST", "/api/v1/flows/flow_1/resume", undefined],
    [
      "updateFlow (pause)",
      (c) => c.updateFlow("flow_1", { enabled: false }),
      "PATCH",
      "/api/v1/flows/flow_1",
      { enabled: false },
    ],
    [
      "deleteCapture",
      (c) => c.deleteCapture("cap/1"),
      "DELETE",
      "/api/v1/captures/cap%2F1",
      undefined,
    ],
    ["listAudits (no project)", (c) => c.listAudits(), "GET", "/api/v1/audits", undefined],
    [
      "listAudits (project)",
      (c) => c.listAudits("proj_1"),
      "GET",
      "/api/v1/audits?projectId=proj_1",
      undefined,
    ],
    ["deleteAudit", (c) => c.deleteAudit("aud_1"), "DELETE", "/api/v1/audits/aud_1", undefined],
    [
      "listComparisons (project)",
      (c) => c.listComparisons("proj_1"),
      "GET",
      "/api/v1/comparisons?projectId=proj_1",
      undefined,
    ],
    [
      "listComparisons (no project)",
      (c) => c.listComparisons(),
      "GET",
      "/api/v1/comparisons",
      undefined,
    ],
    [
      "deleteComparison",
      (c) => c.deleteComparison("cmp_1"),
      "DELETE",
      "/api/v1/comparisons/cmp_1",
      undefined,
    ],
    [
      "getWebhookSigningSecret",
      (c) => c.getWebhookSigningSecret("proj_1"),
      "GET",
      "/api/v1/projects/proj_1/webhook-signing-secret",
      undefined,
    ],
    [
      "rotateWebhookSigningSecret",
      (c) => c.rotateWebhookSigningSecret("proj_1"),
      "POST",
      "/api/v1/projects/proj_1/webhook-signing-secret/rotate",
      undefined,
    ],
    [
      "startFlowRun",
      (c) => c.startFlowRun("flow_1"),
      "POST",
      "/api/v1/flows/flow_1/run",
      undefined,
    ],
    [
      "getFlowRun",
      (c) => c.getFlowRun("flow_1", "run_1"),
      "GET",
      "/api/v1/flows/flow_1/runs/run_1",
      undefined,
    ],
    ["getFlowRuns", (c) => c.getFlowRuns("flow_1"), "GET", "/api/v1/flows/flow_1/runs", undefined],
    [
      "getFlowAlerts",
      (c) => c.getFlowAlerts("flow_1"),
      "GET",
      "/api/v1/flows/flow_1/alerts",
      undefined,
    ],
    [
      "listAlertRoutes",
      (c) => c.listAlertRoutes("prj_1"),
      "GET",
      "/api/projects/prj_1/integrations",
      undefined,
    ],
    [
      "createFlow (alertRouteIds)",
      (c) => c.createFlow({ name: "F", startUrl: "https://a.com", alertRouteIds: ["int_1"] }),
      "POST",
      "/api/v1/flows",
      { name: "F", startUrl: "https://a.com", alertRouteIds: ["int_1"] },
    ],
    [
      "getFlowAlerts (limit)",
      (c) => c.getFlowAlerts("flow_1", { limit: 10 }),
      "GET",
      "/api/v1/flows/flow_1/alerts?limit=10",
      undefined,
    ],
    [
      "updateFlow (alertRules)",
      (c) =>
        c.updateFlow("flow_1", {
          alertRules: [
            { type: "downtime" },
            { type: "selector_text", selector: "#price", match: "changed" },
          ],
        }),
      "PATCH",
      "/api/v1/flows/flow_1",
      {
        alertRules: [
          { type: "downtime" },
          { type: "selector_text", selector: "#price", match: "changed" },
        ],
      },
    ],
    [
      "submitAudit",
      (c) => c.submitAudit({ url: "https://a.com" }),
      "POST",
      "/api/v1/audits",
      { url: "https://a.com" },
    ],
    [
      "submitAudit (webhook)",
      (c) =>
        c.submitAudit({ url: "https://a.com", webhookUrl: "https://h.example/x", projectId: "p" }),
      "POST",
      "/api/v1/audits",
      { url: "https://a.com", webhookUrl: "https://h.example/x", projectId: "p" },
    ],
    ["getAudit", (c) => c.getAudit("aud_1"), "GET", "/api/v1/audits/aud_1", undefined],
    [
      "getComparison",
      (c) => c.getComparison("cmp_1"),
      "GET",
      "/api/v1/comparisons/cmp_1",
      undefined,
    ],
    [
      "submitComparison (default profiles)",
      (c) => c.submitComparison({ url: "https://a.com" }),
      "POST",
      "/api/v1/comparisons",
      { url: "https://a.com", profiles: ["desktop", "iphone_15_pro"] },
    ],
    [
      "submitComparison (custom profiles)",
      (c) => c.submitComparison({ url: "https://a.com", profiles: ["pixel_8"] }),
      "POST",
      "/api/v1/comparisons",
      { url: "https://a.com", profiles: ["pixel_8"] },
    ],
    [
      "submitAudit (options object)",
      (c) => c.submitAudit({ url: "https://a.com", projectId: "p" }),
      "POST",
      "/api/v1/audits",
      { url: "https://a.com", projectId: "p" },
    ],
    [
      "submitComparison (options object, default profiles)",
      (c) => c.submitComparison({ url: "https://a.com", webhookUrl: "https://h.example/x" }),
      "POST",
      "/api/v1/comparisons",
      {
        url: "https://a.com",
        profiles: ["desktop", "iphone_15_pro"],
        webhookUrl: "https://h.example/x",
      },
    ],
    [
      "submitComparison (options object, custom profiles)",
      (c) => c.submitComparison({ url: "https://a.com", profiles: ["desktop", "pixel_8"] }),
      "POST",
      "/api/v1/comparisons",
      { url: "https://a.com", profiles: ["desktop", "pixel_8"] },
    ],
    [
      "submitCapture (preset)",
      (c) => c.submitCapture({ url: "https://a.com", preset: "Mobile dark", fullPage: false }),
      "POST",
      "/api/v1/captures",
      { url: "https://a.com", preset: "Mobile dark", fullPage: false },
    ],
    [
      "captureBatch (preset)",
      (c) => c.captureBatch({ urls: ["https://a.com"], preset: "pst_1" }),
      "POST",
      "/api/v1/captures/batch",
      { urls: ["https://a.com"], preset: "pst_1" },
    ],
    ["listPresets (no project)", (c) => c.listPresets(), "GET", "/api/v1/presets", undefined],
    [
      "listPresets (project)",
      (c) => c.listPresets("proj 1&x"),
      "GET",
      "/api/v1/presets?projectId=proj%201%26x",
      undefined,
    ],
    [
      "createPreset",
      (c) =>
        c.createPreset({
          name: "Mobile dark",
          options: { deviceProfile: "iphone_15_pro", colorScheme: "dark", formats: ["png"] },
        }),
      "POST",
      "/api/v1/presets",
      {
        name: "Mobile dark",
        options: { deviceProfile: "iphone_15_pro", colorScheme: "dark", formats: ["png"] },
      },
    ],
    ["getPreset", (c) => c.getPreset("pst_1"), "GET", "/api/v1/presets/pst_1", undefined],
    [
      "updatePreset",
      (c) => c.updatePreset("pst_1", { name: "Renamed", description: null }),
      "PATCH",
      "/api/v1/presets/pst_1",
      { name: "Renamed", description: null },
    ],
    ["deletePreset", (c) => c.deletePreset("pst_1"), "DELETE", "/api/v1/presets/pst_1", undefined],
    ["capabilities", (c) => c.capabilities(), "GET", "/api/v1/capabilities", undefined],
  ];

  it.each(cases)("%s", async (_name, call, method, path, body) => {
    await call(client);
    const { url, init } = lastCall(fetchMock);
    expect(url).toBe(`https://pixelhook.dev${path}`);
    expect(init.method).toBe(method);
    if (body === undefined) {
      expect(init.body).toBeUndefined();
    } else {
      expect(JSON.parse(String(init.body))).toEqual(body);
    }
    expect(headersOf(init).authorization).toBe(`Bearer ${API_KEY}`);
  });

  it.each([
    [
      "getBatch",
      (c: PixelhookClient) => c.getBatch("a/b?c#d"),
      "/api/v1/captures/batch/a%2Fb%3Fc%23d",
    ],
    ["getCapture", (c: PixelhookClient) => c.getCapture("../x"), "/api/v1/captures/..%2Fx"],
    ["updateFlow", (c: PixelhookClient) => c.updateFlow("f/1", {}), "/api/v1/flows/f%2F1"],
    ["deleteFlow", (c: PixelhookClient) => c.deleteFlow("f 1"), "/api/v1/flows/f%201"],
    ["pauseFlow", (c: PixelhookClient) => c.pauseFlow("f/1"), "/api/v1/flows/f%2F1/pause"],
    ["resumeFlow", (c: PixelhookClient) => c.resumeFlow("f/1"), "/api/v1/flows/f%2F1/resume"],
    ["startFlowRun", (c: PixelhookClient) => c.startFlowRun("f/1"), "/api/v1/flows/f%2F1/run"],
    [
      "getFlowRun",
      (c: PixelhookClient) => c.getFlowRun("f/1", "r/2"),
      "/api/v1/flows/f%2F1/runs/r%2F2",
    ],
    ["getAudit", (c: PixelhookClient) => c.getAudit("a/1"), "/api/v1/audits/a%2F1"],
    ["getFlowRuns", (c: PixelhookClient) => c.getFlowRuns("f/1"), "/api/v1/flows/f%2F1/runs"],
    ["getFlowAlerts", (c: PixelhookClient) => c.getFlowAlerts("f/1"), "/api/v1/flows/f%2F1/alerts"],
    [
      "listAlertRoutes",
      (c: PixelhookClient) => c.listAlertRoutes("p/1"),
      "/api/projects/p%2F1/integrations",
    ],
    ["getPreset", (c: PixelhookClient) => c.getPreset("p/1"), "/api/v1/presets/p%2F1"],
    ["updatePreset", (c: PixelhookClient) => c.updatePreset("p/1", {}), "/api/v1/presets/p%2F1"],
    ["deletePreset", (c: PixelhookClient) => c.deletePreset("p 1"), "/api/v1/presets/p%201"],
  ])("%s percent-encodes path ids", async (_name, call, path) => {
    await call(client);
    expect(lastCall(fetchMock).url).toBe(`https://pixelhook.dev${path}`);
  });
});

describe("query-string encoding", () => {
  it("listCaptures defaults limit to 25", async () => {
    await client.listCaptures();
    expect(lastCall(fetchMock).url).toBe("https://pixelhook.dev/api/v1/captures?limit=25");
  });

  it("listCaptures encodes limit and projectId", async () => {
    await client.listCaptures({ limit: 5, projectId: "p 1&a=b" });
    const url = new URL(lastCall(fetchMock).url);
    expect(url.pathname).toBe("/api/v1/captures");
    expect(Object.fromEntries(url.searchParams)).toEqual({ limit: "5", projectId: "p 1&a=b" });
    expect(url.search).toBe("?limit=5&projectId=p+1%26a%3Db");
  });

  it("listCaptures omits an empty projectId", async () => {
    await client.listCaptures({ projectId: "" });
    expect(lastCall(fetchMock).url).toBe("https://pixelhook.dev/api/v1/captures?limit=25");
  });

  it("listCaptures sends cursor", async () => {
    await client.listCaptures({ limit: 2, cursor: "cap_1" });
    expect(lastCall(fetchMock).url).toBe(
      "https://pixelhook.dev/api/v1/captures?limit=2&cursor=cap_1",
    );
  });

  it("iterateCaptures follows nextCursor until it is null", async () => {
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ captures: [{ id: "a" }, { id: "b" }], nextCursor: "b" }),
      )
      .mockResolvedValueOnce(jsonResponse({ captures: [{ id: "c" }], nextCursor: null }));
    const ids: unknown[] = [];
    for await (const c of client.iterateCaptures({ limit: 2, projectId: "p" })) ids.push(c.id);
    expect(ids).toEqual(["a", "b", "c"]);
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
      "https://pixelhook.dev/api/v1/captures?limit=2&projectId=p",
      "https://pixelhook.dev/api/v1/captures?limit=2&projectId=p&cursor=b",
    ]);
  });

  it("iterateCaptures lets the loop delete every capture it gets", async () => {
    // Like the API: the cursor must be a capture that still exists.
    let stored = ["a", "b", "c", "d", "e"];
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (init?.method === "DELETE") {
        stored = stored.filter((id) => id !== url.pathname.split("/").pop());
        return jsonResponse({ ok: true });
      }
      const cursor = url.searchParams.get("cursor");
      if (cursor && !stored.includes(cursor)) {
        return jsonResponse({ error: { code: "INVALID_CURSOR", message: "deleted" } }, 400);
      }
      const rest = stored.slice(cursor ? stored.indexOf(cursor) + 1 : 0);
      return jsonResponse({
        captures: rest.slice(0, 2).map((id) => ({ id })),
        nextCursor: rest.length > 2 ? rest[1] : null,
      });
    });
    const ids: unknown[] = [];
    for await (const c of client.iterateCaptures({ limit: 2 })) {
      ids.push(c.id);
      await client.deleteCapture(String(c.id));
    }
    expect(ids).toEqual(["a", "b", "c", "d", "e"]);
    expect(stored).toEqual([]);
  });

  it("iterateCaptures requests the next page only when the loop gets to it", async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({ captures: [{ id: "a" }, { id: "b" }], nextCursor: "b" }),
    );
    for await (const c of client.iterateCaptures({ limit: 2 })) if (c.id === "a") break;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("listCaptures and iterateCaptures send the status filter", async () => {
    await client.listCaptures({ status: "failed" });
    expect(lastCall(fetchMock).url).toMatch(/\?limit=25&status=failed$/);
    fetchMock.mockImplementation(async () => jsonResponse({ captures: [], nextCursor: null }));
    for await (const c of client.iterateCaptures({ status: ["failed", "blocked"] })) void c;
    expect(lastCall(fetchMock).url).toMatch(/\?limit=100&status=failed%2Cblocked$/);
  });

  it.each([[[]], [[""]]])("refuses the empty status list %j without a request", async (list) => {
    const status = list as "failed"[];
    await expect(client.listCaptures({ status })).rejects.toThrow(
      /status must not be an empty list/,
    );
    await expect(client.iterateCaptures({ status }).next()).rejects.toThrow(TypeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cancels a capture and a flow run", async () => {
    await client.cancelCapture("cap 1");
    expect(lastCall(fetchMock).url).toBe("https://pixelhook.dev/api/v1/captures/cap%201/cancel");
    expect(lastCall(fetchMock).init.method).toBe("POST");
    await client.cancelFlowRun("flow_1", "run_1");
    expect(lastCall(fetchMock).url).toBe(
      "https://pixelhook.dev/api/v1/flows/flow_1/runs/run_1/cancel",
    );
    expect(lastCall(fetchMock).init.method).toBe("POST");
  });

  it("reads and cancels visual review builds", async () => {
    await client.listVisualReviewBuilds("proj 1");
    expect(lastCall(fetchMock).url).toBe(
      "https://pixelhook.dev/api/v1/visual-reviews/builds?projectId=proj%201",
    );
    await client.getVisualReviewBuild("vb 1");
    expect(lastCall(fetchMock).url).toBe(
      "https://pixelhook.dev/api/v1/visual-reviews/builds/vb%201",
    );
    expect(lastCall(fetchMock).init.method).toBe("GET");
    await client.cancelVisualReviewBuild("vb_1");
    expect(lastCall(fetchMock).url).toBe(
      "https://pixelhook.dev/api/v1/visual-reviews/builds/vb_1/cancel",
    );
    expect(lastCall(fetchMock).init.method).toBe("POST");
  });

  it("downloads the image and the difference of a visual review screenshot", async () => {
    fetchMock.mockImplementation(async () => new Response(new Uint8Array([1, 2, 3])));
    expect(await client.downloadVisualReviewImage("vs_1")).toEqual(new Uint8Array([1, 2, 3]));
    expect(lastCall(fetchMock).url).toBe(
      "https://pixelhook.dev/api/v1/visual-reviews/snapshots/vs_1/image",
    );
    await client.downloadVisualReviewImage("vs_1", "diff");
    expect(lastCall(fetchMock).url).toBe(
      "https://pixelhook.dev/api/v1/visual-reviews/snapshots/vs_1/diff",
    );
  });

  it.each(["", ".", ".."])("refuses the id %j, which fetch would resolve away", async (id) => {
    await expect(client.getCapture(id)).rejects.toThrow(/An id must not be/);
    await expect(client.getFlowRun(id, "x")).rejects.toThrow(/An id must not be/);
    await expect(client.downloadArtifact(id)).rejects.toThrow(/An id must not be/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("listRuns requires projectId and only includes provided filters", async () => {
    await client.listRuns({ projectId: "proj_1" });
    expect(lastCall(fetchMock).url).toBe("https://pixelhook.dev/api/v1/runs?projectId=proj_1");
  });

  it("listRuns serializes every filter including zero offsets", async () => {
    await client.listRuns({
      projectId: "proj_1",
      status: "failed",
      flowId: "flow_1",
      search: "home page",
      limit: 10,
      offset: 0,
    });
    const url = new URL(lastCall(fetchMock).url);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      projectId: "proj_1",
      status: "failed",
      flowId: "flow_1",
      search: "home page",
      limit: "10",
      offset: "0",
    });
  });

  it("listRuns supports offset-based pagination across pages", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ runs: [{ id: 1 }, { id: 2 }], summary: {}, total: 3, limit: 2, offset: 0 }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ runs: [{ id: 3 }], summary: {}, total: 3, limit: 2, offset: 2 }),
      );
    const all: unknown[] = [];
    let offset = 0;
    for (;;) {
      const page = await client.listRuns({ projectId: "p", limit: 2, offset });
      all.push(...page.runs);
      offset += page.runs.length;
      if (offset >= page.total || page.runs.length === 0) break;
    }
    expect(all).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(
      fetchMock.mock.calls.map((c) => new URL(String(c[0])).searchParams.get("offset")),
    ).toEqual(["0", "2"]);
  });
});

describe("error mapping", () => {
  it("maps an error envelope to PixelhookError with status, code, message", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { code: "quota_exceeded", message: "Monthly quota exceeded" } }, 429),
    );
    const err = await client.capture({ url: "https://a.com" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PixelhookError);
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({
      name: "PixelhookError",
      status: 429,
      code: "quota_exceeded",
      message: "Monthly quota exceeded",
    });
  });

  it.each([400, 401, 403, 404, 422, 500, 503])("treats HTTP %i as an error", async (status) => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { message: "nope" } }, status));
    await expect(client.capabilities()).rejects.toMatchObject({ status, message: "nope" });
  });

  it("falls back to a generic message when the envelope has no message", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 500));
    await expect(client.capabilities()).rejects.toMatchObject({
      status: 500,
      code: undefined,
      message: "Pixelhook API error (500)",
    });
  });

  it("tolerates a string `error` field", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "boom" }, 400));
    await expect(client.capabilities()).rejects.toMatchObject({
      status: 400,
      message: "Pixelhook API error (400)",
    });
  });

  it("maps a non-JSON error body (e.g. proxy HTML) to PixelhookError", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response("<html>502 Bad Gateway</html>", {
        status: 502,
        headers: { "Content-Type": "text/html" },
      }),
    );
    const err = await client.capabilities().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PixelhookError);
    expect(err).toMatchObject({ status: 502, message: "Pixelhook API error (502)" });
  });

  it("maps a non-JSON 2xx body to PixelhookError", async () => {
    fetchMock.mockResolvedValueOnce(new Response("not json", { status: 200 }));
    await expect(client.capabilities()).rejects.toMatchObject({
      name: "PixelhookError",
      status: 200,
    });
  });

  it("wraps network failures from fetch in PixelhookConnectionError", async () => {
    const boom = new TypeError("fetch failed");
    fetchMock.mockRejectedValueOnce(boom);
    const err = (await client.capabilities().catch((e: unknown) => e)) as PixelhookConnectionError;
    expect(err).toBeInstanceOf(PixelhookConnectionError);
    expect(err).toBeInstanceOf(PixelhookError);
    expect(err).toMatchObject({
      name: "PixelhookConnectionError",
      code: "CONNECTION_ERROR",
      status: 0,
      phase: "request",
      attempts: 1,
    });
    expect(err.cause).toBe(boom);
  });

  it("rejects with the capture record when the capture ran but failed", async () => {
    const failed = {
      id: "cap_f",
      status: "failed",
      errorCode: "FLOW_STEP_FAILED",
      errorMessage: "Step 3 failed",
      creditsCharged: 1,
    };
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ id: "cap_f", status: "queued", statusUrl: "/api/v1/captures/cap_f" }, 202),
      )
      .mockResolvedValueOnce(jsonResponse({ capture: failed }));
    const err = (await client
      .capture({ url: "https://a.com" }, { intervalMs: 1 })
      .catch((e: unknown) => e)) as PixelhookError;
    expect(err).toBeInstanceOf(PixelhookError);
    expect(err.status).toBe(422);
    expect(err.code).toBe("FLOW_STEP_FAILED");
    expect(err.message).toBe("Step 3 failed");
    expect(err.body).toEqual(failed);
  });

  it("does not retry failed requests with maxRetries: 0", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: { message: "down" } }, 503));
    await expect(client.capabilities()).rejects.toBeInstanceOf(PixelhookError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("downloadArtifact", () => {
  it("returns raw bytes and sends only the auth header", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    fetchMock.mockResolvedValueOnce(new Response(bytes, { status: 200 }));
    const out = await client.downloadArtifact("cap_1");
    expect(out).toBeInstanceOf(Uint8Array);
    expect(Array.from(out)).toEqual(Array.from(bytes));
    const { url, init } = lastCall(fetchMock);
    expect(url).toBe("https://pixelhook.dev/api/v1/captures/cap_1/artifact");
    expect(headersOf(init)).toEqual({
      authorization: `Bearer ${API_KEY}`,
      "user-agent": `pixelhook-js/${SDK_VERSION}`,
      "x-pixelhook-client": `pixelhook-js/${SDK_VERSION}`,
    });
    expect(init.method ?? "GET").toBe("GET");
  });

  it("adds an encoded kind query parameter", async () => {
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([1]), { status: 200 }));
    await client.downloadArtifact("cap/1", "pdf");
    expect(lastCall(fetchMock).url).toBe(
      "https://pixelhook.dev/api/v1/captures/cap%2F1/artifact?kind=pdf",
    );
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([1]), { status: 200 }));
    await client.downloadArtifact("cap_1", "mhtml");
    expect(lastCall(fetchMock).url).toBe(
      "https://pixelhook.dev/api/v1/captures/cap_1/artifact?kind=mhtml",
    );
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([1]), { status: 200 }));
    await client.downloadArtifact("cap/1", "pdf");
    expect(lastCall(fetchMock).url).toBe(
      "https://pixelhook.dev/api/v1/captures/cap%2F1/artifact?kind=pdf",
    );
  });

  it("output can be base64-encoded losslessly", async () => {
    const bytes = new Uint8Array(256).map((_, i) => i);
    fetchMock.mockResolvedValueOnce(new Response(bytes, { status: 200 }));
    const out = await client.downloadArtifact("cap_1");
    const b64 = Buffer.from(out).toString("base64");
    expect(Buffer.from(b64, "base64").equals(Buffer.from(bytes))).toBe(true);
  });

  it("throws PixelhookError on non-2xx", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { message: "gone" } }, 404));
    await expect(client.downloadArtifact("cap_1", "video")).rejects.toMatchObject({
      name: "PixelhookError",
      status: 404,
      message: "gone",
    });
  });
});

describe("request timeout", () => {
  function hangingFetch(): FetchMock {
    return vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          signal?.addEventListener("abort", () => reject(signal.reason));
        }),
    );
  }

  it("passes an AbortSignal to fetch by default (60s)", async () => {
    const spy = vi.spyOn(AbortSignal, "timeout");
    await client.capabilities();
    expect(spy).toHaveBeenCalledWith(60_000);
    expect(lastCall(fetchMock).init.signal).toBeInstanceOf(AbortSignal);
    spy.mockRestore();
  });

  it("rejects with PixelhookError code TIMEOUT when the timeout elapses", async () => {
    const hanging = hangingFetch();
    vi.stubGlobal("fetch", hanging);
    const c = new PixelhookClient({ apiKey: API_KEY, timeoutMs: 20, maxRetries: 0 });
    const err = await c.capabilities().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PixelhookError);
    expect(err).toMatchObject({ code: "TIMEOUT", status: 0 });
  });

  it("applies the timeout to artifact downloads", async () => {
    vi.stubGlobal("fetch", hangingFetch());
    const c = new PixelhookClient({ apiKey: API_KEY, timeoutMs: 20, maxRetries: 0 });
    await expect(c.downloadArtifact("cap_1")).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("timeoutMs: 0 disables the timeout", async () => {
    const c = new PixelhookClient({ apiKey: API_KEY, timeoutMs: 0 });
    await c.capabilities();
    expect(lastCall(fetchMock).init.signal).toBeUndefined();
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])("rejects timeoutMs %s", (timeoutMs) => {
    expect(() => new PixelhookClient({ apiKey: API_KEY, timeoutMs })).toThrow(/timeoutMs/);
  });
});

describe("typed responses", () => {
  it("returns comparison results with contentParityPct and latencyDeltaMs", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(
          { id: "cmp_1", status: "queued", statusUrl: "/api/v1/comparisons/cmp_1" },
          202,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          comparison: {
            id: "cmp_1",
            status: "completed",
            url: "https://a.com",
            zeroRetention: false,
            creditsCharged: 2,
            summary: { profilesCompared: 2, succeeded: 2, textLengthDeltaMax: 5 },
            results: [
              { profile: "desktop", status: "completed", contentParityPct: 100, latencyDeltaMs: 0 },
              {
                profile: "pixel_8",
                status: "completed",
                contentParityPct: 97,
                latencyDeltaMs: 120,
              },
            ],
          },
        }),
      );
    const res = await client.compare(
      { url: "https://a.com", profiles: ["desktop", "pixel_8"] },
      { intervalMs: 1 },
    );
    const parity: number = res.results[1].contentParityPct;
    const delta: number = res.results[1].latencyDeltaMs;
    expect([parity, delta]).toEqual([97, 120]);
  });

  it("deleteFlow resolves with { ok, deletedFlowId }", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, deletedFlowId: "flow_1" }));
    const res = await client.deleteFlow("flow_1");
    const id: string = res.deletedFlowId;
    expect(res.ok).toBe(true);
    expect(id).toBe("flow_1");
  });
});

describe("asynchronous jobs", () => {
  const accepted = (id: string, path: string) =>
    jsonResponse({ id, status: "queued", statusUrl: path, estimatedCredits: 1 }, 202);

  it("capture() submits, polls until the capture finishes and returns the record", async () => {
    fetchMock
      .mockResolvedValueOnce(accepted("cap_1", "/api/v1/captures/cap_1"))
      .mockResolvedValueOnce(jsonResponse({ capture: { id: "cap_1", status: "queued" } }))
      .mockResolvedValueOnce(jsonResponse({ capture: { id: "cap_1", status: "running" } }))
      .mockResolvedValueOnce(
        jsonResponse({
          capture: { id: "cap_1", status: "completed", pageTitle: "Hi", creditsCharged: 1 },
        }),
      );
    const record = await client.capture({ url: "https://a.com" }, { intervalMs: 1 });
    expect(record).toMatchObject({ id: "cap_1", status: "completed", pageTitle: "Hi" });
    const urls = fetchMock.mock.calls.map((c) => `${c[1]?.method} ${String(c[0])}`);
    expect(urls).toEqual([
      "POST https://pixelhook.dev/api/v1/captures",
      "GET https://pixelhook.dev/api/v1/captures/cap_1",
      "GET https://pixelhook.dev/api/v1/captures/cap_1",
      "GET https://pixelhook.dev/api/v1/captures/cap_1",
    ]);
  });

  it("rejects with JOB_TIMEOUT when the job outlives the wait limit", async () => {
    fetchMock
      .mockResolvedValueOnce(accepted("cap_2", "/api/v1/captures/cap_2"))
      .mockResolvedValue(jsonResponse({ capture: { id: "cap_2", status: "running" } }));
    const err = (await client
      .capture({ url: "https://a.com" }, { timeoutMs: 30, intervalMs: 10 })
      .catch((e: unknown) => e)) as PixelhookError;
    expect(err).toBeInstanceOf(PixelhookError);
    expect(err.code).toBe("JOB_TIMEOUT");
  });

  it("does not poll when the submission is rejected", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { code: "ZERO_RETENTION_DELIVERY_REQUIRED", message: "x" } }, 400),
    );
    const err = (await client
      .capture({ url: "https://a.com", zeroRetention: true })
      .catch((e: unknown) => e)) as PixelhookError;
    expect(err.code).toBe("ZERO_RETENTION_DELIVERY_REQUIRED");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("audit() waits for the report and rejects a failed audit", async () => {
    fetchMock
      .mockResolvedValueOnce(accepted("aud_1", "/api/v1/audits/aud_1"))
      .mockResolvedValueOnce(
        jsonResponse({ audit: { id: "aud_1", status: "completed", scores: { seo: 90 } } }),
      );
    await expect(client.audit({ url: "https://a.com" }, { intervalMs: 1 })).resolves.toMatchObject({
      scores: { seo: 90 },
    });

    fetchMock
      .mockResolvedValueOnce(accepted("aud_2", "/api/v1/audits/aud_2"))
      .mockResolvedValueOnce(
        jsonResponse({
          audit: { id: "aud_2", status: "failed", error: { code: "QUOTA", message: "no" } },
        }),
      );
    const err = (await client
      .audit({ url: "https://a.com" }, { intervalMs: 1 })
      .catch((e: unknown) => e)) as PixelhookError;
    expect(err.code).toBe("QUOTA");
  });

  it("audit() and compare() take one options object", async () => {
    fetchMock
      .mockResolvedValueOnce(accepted("aud_3", "/api/v1/audits/aud_3"))
      .mockResolvedValueOnce(
        jsonResponse({ audit: { id: "aud_3", status: "completed", scores: { seo: 80 } } }),
      );
    await expect(
      client.audit({ url: "https://a.com", projectId: "p" }, { intervalMs: 1 }),
    ).resolves.toMatchObject({ scores: { seo: 80 } });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      url: "https://a.com",
      projectId: "p",
    });

    fetchMock.mockClear();
    fetchMock
      .mockResolvedValueOnce(accepted("cmp_3", "/api/v1/comparisons/cmp_3"))
      .mockResolvedValueOnce(
        jsonResponse({
          comparison: {
            id: "cmp_3",
            status: "completed",
            url: "https://a.com",
            zeroRetention: false,
            creditsCharged: 3,
            summary: { profilesCompared: 3, succeeded: 3, textLengthDeltaMax: 0 },
            results: [],
          },
        }),
      );
    const res = await client.compare(
      { url: "https://a.com", profiles: ["desktop", "ipad_pro", "pixel_8"] },
      { intervalMs: 1, idempotencyKey: "cmp-key-1" },
    );
    expect(res.creditsCharged).toBe(3);
    const submit = fetchMock.mock.calls[0];
    expect(JSON.parse(String(submit[1]?.body))).toEqual({
      url: "https://a.com",
      profiles: ["desktop", "ipad_pro", "pixel_8"],
    });
    expect(headersOf(submit[1] ?? {})["idempotency-key"]).toBe("cmp-key-1");
  });

  it("audit() and compare() reject an argument that is not an options object", async () => {
    await expect(client.audit(null as unknown as AuditOptions)).rejects.toThrow(TypeError);
    await expect(client.audit("https://a.com" as unknown as AuditOptions)).rejects.toThrow(
      TypeError,
    );
    await expect(client.compare(["https://a.com"] as unknown as CompareOptions)).rejects.toThrow(
      /options object with a url/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("createPreset, getPreset and updatePreset resolve with { preset }", async () => {
    const preset = {
      id: "pst_1",
      projectId: "proj_1",
      name: "Mobile dark",
      description: null,
      options: { deviceProfile: "iphone_15_pro" },
      createdAt: "2026-12-17T00:00:00.000Z",
    };
    fetchMock.mockImplementation(async () => jsonResponse({ preset }, 201));
    await expect(
      client.createPreset({ name: "Mobile dark", options: { deviceProfile: "iphone_15_pro" } }),
    ).resolves.toEqual({ preset });
    await expect(client.getPreset("pst_1")).resolves.toEqual({ preset });
    await expect(client.updatePreset("pst_1", { description: "x" })).resolves.toEqual({ preset });
  });

  it("runFlow() starts the run and resolves with the finished run, failed or not", async () => {
    fetchMock
      .mockResolvedValueOnce(accepted("run_1", "/api/v1/flows/flow_1/runs/run_1"))
      .mockResolvedValueOnce(
        jsonResponse({ run: { id: "run_1", status: "running" }, captures: [] }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          run: { id: "run_1", status: "failed", errorMessage: "boom" },
          captures: [],
        }),
      );
    const res = await client.runFlow("flow_1", { intervalMs: 1 });
    expect(res.run).toMatchObject({ id: "run_1", status: "failed", errorMessage: "boom" });
    expect(lastCall(fetchMock).url).toBe("https://pixelhook.dev/api/v1/flows/flow_1/runs/run_1");
  });
});

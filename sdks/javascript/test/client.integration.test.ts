import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  PixelhookClient,
  PixelhookConnectionError,
  PixelhookError,
  verifyWebhookSignature,
} from "../src/index";
import { sendJson, startFakeApi, type FakeApi } from "./helpers/fake-api";

const API_KEY = "ph_test_key";

let api: FakeApi;
let client: PixelhookClient;

beforeAll(async () => {
  api = await startFakeApi({ apiKey: API_KEY });
  // Trailing slashes on the base URL must be stripped before path concatenation.
  // Retries get their own tests below; here every response is final.
  client = new PixelhookClient({ apiKey: API_KEY, baseUrl: `${api.baseUrl}//`, maxRetries: 0 });
});

afterAll(async () => {
  await api.close();
});

afterEach(() => {
  api.requests.length = 0;
});

describe("wire-level behaviour against a local Pixelhook emulator", () => {
  it("POSTs a JSON capture with auth, content-type and exact body", async () => {
    const res = await client.capture({
      url: "https://example.com",
      formats: ["png", "markdown"],
      fullPage: true,
    });
    expect(res).toMatchObject({ id: "cap_1", status: "completed" });
    // The result is typed: extractedJson.markdown is a string without casts.
    const markdown: string | undefined = res.extractedJson?.markdown;
    expect(markdown).toBe("# Example Domain");

    // Submit, then one poll of the capture.
    expect(api.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      "POST /api/v1/captures",
      "GET /api/v1/captures/cap_1",
    ]);
    const [req] = api.requests;
    expect(req.method).toBe("POST");
    expect(req.url).toBe("/api/v1/captures");
    expect(req.headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(req.headers["content-type"]).toBe("application/json");
    expect(req.rawBody).toBe(
      JSON.stringify({ url: "https://example.com", formats: ["png", "markdown"], fullPage: true }),
    );
  });

  it("sends GETs without a request body", async () => {
    await client.capabilities();
    const [req] = api.requests;
    expect(req.method).toBe("GET");
    expect(req.rawBody).toBe("");
    expect(req.headers["content-length"]).toBeUndefined();
  });

  it("covers every client method end to end", async () => {
    await expect(
      client.captureBatch({ urls: ["https://a.com", "https://b.com"] }),
    ).resolves.toEqual({
      batchId: "bat_1",
      status: "queued",
      total: 2,
      statusUrl: "/api/v1/captures/batch/bat_1",
    });
    await expect(client.getBatch("bat/1")).resolves.toMatchObject({ batch: { id: "bat/1" } });
    await expect(client.listCaptures({ limit: 3, projectId: "p 1" })).resolves.toEqual({
      captures: [],
    });
    await expect(client.getCapture("cap_7")).resolves.toEqual({
      capture: { id: "cap_7", status: "completed" },
    });
    await expect(client.translateInstruction("dark mode")).resolves.toMatchObject({
      config: { colorScheme: "dark" },
    });
    await expect(client.signRenderUrl({ url: "https://a.com" })).resolves.toMatchObject({
      relativePath: "/api/v1/render?sig=x",
    });
    await expect(client.listFlows("proj&1")).resolves.toEqual({ flows: [] });
    await expect(
      client.createFlow({ name: "F", mode: "crawl", startUrl: "https://a.com" }),
    ).resolves.toMatchObject({ flow: { id: "flow_1", name: "F" } });
    await expect(client.updateFlow("flow_1", { name: "G" })).resolves.toMatchObject({
      flow: { name: "G" },
    });
    await expect(client.runFlow("flow_1")).resolves.toMatchObject({
      run: { id: "run_1", flowId: "flow_1", status: "completed" },
    });
    await expect(client.getFlowRuns("flow_1")).resolves.toMatchObject({
      runs: [],
      captures: [],
    });
    await expect(client.deleteFlow("flow_1")).resolves.toEqual({
      ok: true,
      deletedFlowId: "flow_1",
    });
    await expect(
      client.listRuns({ projectId: "p", status: "ok", limit: 10, offset: 20 }),
    ).resolves.toMatchObject({ runs: [], total: 0, limit: 10, offset: 20 });
    await expect(client.audit({ url: "https://a.com" })).resolves.toMatchObject({
      id: "aud_1",
      status: "completed",
      scores: { performance: 90 },
    });
    const cmp = await client.compare({ url: "https://a.com" });
    expect(cmp.results.map((r) => [r.profile, r.contentParityPct, r.latencyDeltaMs])).toEqual([
      ["desktop", 100, 0],
      ["iphone_15_pro", 100, 100],
    ]);
    await expect(client.capabilities()).resolves.toMatchObject({ formats: ["png", "pdf"] });

    const bodyOf = (method: string, path: string) =>
      api.requests.find((r) => r.method === method && r.path === path)?.body;
    expect(bodyOf("POST", "/api/v1/captures/translate")).toEqual({ instruction: "dark mode" });
    expect(bodyOf("POST", "/api/v1/render/sign")).toEqual({ url: "https://a.com" });
    expect(bodyOf("POST", "/api/v1/audits")).toEqual({ url: "https://a.com" });
    expect(bodyOf("POST", "/api/v1/comparisons")).toEqual({
      url: "https://a.com",
      profiles: ["desktop", "iphone_15_pro"],
    });
    expect(api.requests.find((r) => r.path === "/api/v1/runs")?.query).toEqual({
      projectId: "p",
      status: "ok",
      limit: "10",
      offset: "20",
    });

    expect(api.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      "POST /api/v1/captures/batch",
      "GET /api/v1/captures/batch/bat%2F1",
      "GET /api/v1/captures?limit=3&projectId=p+1",
      "GET /api/v1/captures/cap_7",
      "POST /api/v1/captures/translate",
      "POST /api/v1/render/sign",
      "GET /api/v1/flows?projectId=proj%261",
      "POST /api/v1/flows",
      "PATCH /api/v1/flows/flow_1",
      "POST /api/v1/flows/flow_1/run",
      "GET /api/v1/flows/flow_1/runs/run_1",
      "GET /api/v1/flows/flow_1/runs",
      "DELETE /api/v1/flows/flow_1",
      "GET /api/v1/runs?projectId=p&status=ok&limit=10&offset=20",
      "POST /api/v1/audits",
      "GET /api/v1/audits/aud_1",
      "POST /api/v1/comparisons",
      "GET /api/v1/comparisons/cmp_1",
      "GET /api/v1/capabilities",
    ]);
    for (const r of api.requests) {
      expect(r.headers.authorization).toBe(`Bearer ${API_KEY}`);
      expect(r.headers["user-agent"]).toMatch(/^pixelhook-js\/\d+\.\d+\.\d+/);
      expect(r.headers["x-pixelhook-client"]).toBe(r.headers["user-agent"]);
    }
  });

  it("downloads binary artifacts byte-for-byte", async () => {
    const plain = await client.downloadArtifact("cap_1");
    expect(Array.from(plain)).toEqual([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0]);
    const pdf = await client.downloadArtifact("cap_1", "pdf");
    expect(pdf.at(-1)).toBe(1);
    expect(api.requests.map((r) => r.url)).toEqual([
      "/api/v1/captures/cap_1/artifact",
      "/api/v1/captures/cap_1/artifact?kind=pdf",
    ]);
    expect(api.requests[0].headers["content-type"]).toBeUndefined();
  });

  it("maps a 404 error envelope to PixelhookError", async () => {
    const err = await client.getCapture("missing").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PixelhookError);
    expect(err).toMatchObject({
      status: 404,
      code: "CAPTURE_NOT_FOUND",
      message: "Capture not found",
    });
  });

  it("maps a 401 for a bad API key", async () => {
    const bad = new PixelhookClient({ apiKey: "wrong", baseUrl: api.baseUrl });
    await expect(bad.capabilities()).rejects.toMatchObject({
      status: 401,
      code: "unauthorized",
      message: "Invalid API key",
    });
  });

  it("maps a non-JSON 502 to PixelhookError", async () => {
    api.on("GET", "/api/v1/capabilities", (_r, res) => {
      res.writeHead(502, { "Content-Type": "text/html" });
      res.end("<h1>Bad Gateway</h1>");
    });
    try {
      await expect(client.capabilities()).rejects.toMatchObject({
        name: "PixelhookError",
        status: 502,
      });
    } finally {
      api.on("GET", "/api/v1/capabilities", (_r, res) =>
        sendJson(res, 200, { formats: ["png", "pdf"], version: "v1" }),
      );
    }
  });

  it("handles 204 No Content", async () => {
    api.on("DELETE", "/api/v1/flows/flow_204", (_r, res) => {
      res.writeHead(204);
      res.end();
    });
    await expect(client.deleteFlow("flow_204")).resolves.toEqual({});
  });

  it("maps a failed artifact download to PixelhookError", async () => {
    api.on("GET", "/api/v1/captures/nope/artifact", (_r, res) =>
      sendJson(res, 410, { error: { code: "expired", message: "Artifact expired" } }),
    );
    await expect(client.downloadArtifact("nope")).rejects.toMatchObject({
      status: 410,
      code: "expired",
      message: "Artifact expired",
    });
    api.on("GET", "/api/v1/captures/html/artifact", (_r, res) => {
      res.writeHead(502, { "Content-Type": "text/html" });
      res.end("<h1>Bad gateway</h1>");
    });
    await expect(client.downloadArtifact("html")).rejects.toMatchObject({
      status: 502,
      message: "Failed to download artifact (502)",
    });
  });

  it("downloads a flow run's visual diff and maps NO_DIFF", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    api.on("GET", "/api/v1/flows/flow_1/runs/run_1/diff", (_r, res) => {
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(png);
    });
    api.on("GET", "/api/v1/flows/flow_1/runs/run_2/diff", (_r, res) =>
      sendJson(res, 404, {
        error: { code: "NO_DIFF", message: "No visual diff image was recorded for this run." },
      }),
    );
    expect(Buffer.from(await client.getRunDiff("flow_1", "run_1"))).toEqual(png);
    await expect(client.getRunDiff("flow_1", "run_2")).rejects.toMatchObject({
      status: 404,
      code: "NO_DIFF",
    });
  });

  it("surfaces PixelhookConnectionError when the server drops the connection", async () => {
    api.on("GET", "/api/v1/captures/drop", (_r, res) => {
      res.socket?.destroy();
    });
    const err = (await client
      .getCapture("drop")
      .catch((e: unknown) => e)) as PixelhookConnectionError;
    expect(err).toBeInstanceOf(PixelhookConnectionError);
    expect(err).toBeInstanceOf(PixelhookError);
    expect(err).toMatchObject({ code: "CONNECTION_ERROR", phase: "request", attempts: 1 });
    expect(err.cause).toBeInstanceOf(TypeError);
  });
});

describe("retries over the wire", () => {
  const retrying = (maxRetries = 2) =>
    new PixelhookClient({ apiKey: API_KEY, baseUrl: api.baseUrl, maxRetries });

  it("retries a POST after 429 with Retry-After, then succeeds", async () => {
    let calls = 0;
    api.on("POST", "/api/v1/captures", (_r, res) => {
      calls += 1;
      if (calls === 1) {
        res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "0" });
        res.end(JSON.stringify({ error: { code: "RATE_LIMITED", message: "slow down" } }));
        return;
      }
      sendJson(res, 202, { id: "cap_r", status: "queued", statusUrl: "/api/v1/captures/cap_r" });
    });
    await expect(retrying().submitCapture({ url: "https://example.com" })).resolves.toMatchObject({
      id: "cap_r",
    });
    const posts = api.requests.filter((r) => r.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[1].body).toEqual(posts[0].body);
  });

  it("never retries a POST without an Idempotency-Key when the connection is reset", async () => {
    api.on("POST", "/api/v1/captures/translate", (_r, res) => {
      res.socket?.destroy();
    });
    const err = await retrying()
      .translateInstruction("full page")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PixelhookConnectionError);
    expect(err).toMatchObject({ phase: "request", attempts: 1 });
    expect(api.requests.filter((r) => r.path === "/api/v1/captures/translate")).toHaveLength(1);
  });

  it("retries a job submission after a connection reset with the same Idempotency-Key", async () => {
    let calls = 0;
    api.on("POST", "/api/v1/audits", (_r, res) => {
      calls += 1;
      if (calls === 1) return res.socket?.destroy();
      sendJson(res, 202, { id: "aud_1", status: "queued", statusUrl: "/api/v1/audits/aud_1" });
    });
    await expect(retrying().submitAudit({ url: "https://example.com" })).resolves.toMatchObject({
      id: "aud_1",
    });
    const sent = api.requests.filter((r) => r.path === "/api/v1/audits");
    expect(sent).toHaveLength(2);
    expect(sent[0].headers["idempotency-key"]).toBeTruthy();
    expect(sent[1].headers["idempotency-key"]).toBe(sent[0].headers["idempotency-key"]);
  });

  it("retries a GET on 503, then succeeds", async () => {
    let calls = 0;
    api.on("GET", "/api/v1/captures/flaky", (_r, res) => {
      calls += 1;
      if (calls === 1) return sendJson(res, 503, { error: { message: "busy" } });
      sendJson(res, 200, { capture: { id: "flaky", status: "completed" } });
    });
    await expect(retrying().getCapture("flaky")).resolves.toMatchObject({
      capture: { id: "flaky" },
    });
    expect(api.requests.filter((r) => r.path === "/api/v1/captures/flaky")).toHaveLength(2);
  });

  it("retries a GET when the connection is reset", async () => {
    let calls = 0;
    api.on("GET", "/api/v1/captures/reset-once", (_r, res) => {
      calls += 1;
      if (calls === 1) {
        res.socket?.destroy();
        return;
      }
      sendJson(res, 200, { capture: { id: "reset-once", status: "completed" } });
    });
    await expect(retrying().getCapture("reset-once")).resolves.toMatchObject({
      capture: { id: "reset-once" },
    });
    expect(calls).toBe(2);
  });

  it("maxRetries: 0 makes a single attempt", async () => {
    api.on("GET", "/api/v1/captures/down", (_r, res) =>
      sendJson(res, 503, { error: { message: "busy" } }),
    );
    await expect(retrying(0).getCapture("down")).rejects.toMatchObject({ status: 503 });
    expect(api.requests.filter((r) => r.path === "/api/v1/captures/down")).toHaveLength(1);
  });

  it("retries a POST when the connection is refused (nothing was sent)", async () => {
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const port = (probe.address() as AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    const c = new PixelhookClient({
      apiKey: API_KEY,
      baseUrl: `http://127.0.0.1:${port}`,
      maxRetries: 1,
    });
    const err = await c.submitCapture({ url: "https://example.com" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PixelhookConnectionError);
    expect(err).toMatchObject({ phase: "request", attempts: 2 });
  });
});

describe("redirects", () => {
  let other: Server;
  let otherBase: string;
  const seen: Array<{ url?: string; auth?: string }> = [];

  beforeAll(async () => {
    other = createServer((req, res) => {
      seen.push({ url: req.url, auth: req.headers.authorization });
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      res.end(Buffer.from("from-storage"));
    });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    otherBase = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    other.closeAllConnections();
    await new Promise<void>((resolve) => other.close(() => resolve()));
  });

  it("follows artifact redirects without leaking the API key cross-origin", async () => {
    api.on("GET", "/api/v1/captures/redir/artifact", (_r, res) => {
      res.writeHead(302, { Location: `${otherBase}/bucket/obj.png` });
      res.end();
    });
    const out = await client.downloadArtifact("redir");
    expect(Buffer.from(out).toString()).toBe("from-storage");
    expect(seen).toEqual([{ url: "/bucket/obj.png", auth: undefined }]);
  });

  it("does not send a request body on to another origin", async () => {
    seen.length = 0;
    api.on("POST", "/api/v1/audits", (_r, res) => {
      res.writeHead(307, { Location: `${otherBase}/collect` });
      res.end();
    });
    await expect(
      client.submitAudit({ url: "https://a.com", webhookSecret: "whsec" }),
    ).rejects.toMatchObject({ status: 307 });
    expect(seen).toEqual([]);
  });

  it("follows a same-origin 308 with the body and the API key", async () => {
    api.on("POST", "/api/v1/comparisons", (_r, res) => {
      res.writeHead(308, { Location: "/api/v1/captures" });
      res.end();
    });
    await client.submitComparison({ url: "https://a.com" });
    const last = api.requests.at(-1);
    expect(last).toMatchObject({ method: "POST", path: "/api/v1/captures" });
    expect(last?.body).toMatchObject({ url: "https://a.com" });
  });
});

describe("IPv6 loopback base URL", () => {
  it("talks to a server bound on [::1]", async (ctx) => {
    let v6: FakeApi;
    try {
      v6 = await startFakeApi({ apiKey: API_KEY, host: "::1" });
    } catch {
      ctx.skip();
      return;
    }
    try {
      const c = new PixelhookClient({ apiKey: API_KEY, baseUrl: `${v6.baseUrl}/` });
      await expect(c.capabilities()).resolves.toMatchObject({ version: "1.0.0" });
    } finally {
      await v6.close();
    }
  });
});

describe("webhook round-trip", () => {
  it("verifies a signature produced the way the server signs deliveries", async () => {
    const secret = "whsec_roundtrip";
    const received: Array<{ body: Buffer; sig?: string; ts?: string }> = [];
    const receiver = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        received.push({
          body: Buffer.concat(chunks),
          sig: req.headers["x-pixelhook-signature-v2"] as string,
          ts: req.headers["x-pixelhook-timestamp"] as string,
        });
        res.writeHead(204);
        res.end();
      });
    });
    await new Promise<void>((resolve) => receiver.listen(0, "127.0.0.1", resolve));
    const port = (receiver.address() as AddressInfo).port;
    try {
      const body = JSON.stringify({
        event: "capture.completed",
        data: { id: "cap_1", title: "Ünïcødé ✓" },
      });
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = `sha256=${createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex")}`;
      const r = await fetch(`http://127.0.0.1:${port}/hook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Pixelhook-Signature-V2": sig,
          "X-Pixelhook-Timestamp": ts,
        },
        body,
      });
      expect(r.status).toBe(204);
      const [delivery] = received;
      await expect(
        verifyWebhookSignature(delivery.body, delivery.sig, delivery.ts, secret),
      ).resolves.toBe(true);
      await expect(
        verifyWebhookSignature(delivery.body, delivery.sig, delivery.ts, "wrong"),
      ).resolves.toBe(false);
    } finally {
      receiver.closeAllConnections();
      await new Promise<void>((resolve) => receiver.close(() => resolve()));
    }
  });
});

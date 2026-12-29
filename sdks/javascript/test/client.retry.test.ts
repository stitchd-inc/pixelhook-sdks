import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PixelhookClient, PixelhookConnectionError, PixelhookError } from "../src/index";

const API_KEY = "ph_live_retry";

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/** A fetch failure the way undici reports it: `TypeError("fetch failed")` with `cause.code`. */
function fetchFailed(code: string): TypeError {
  const cause = Object.assign(new Error(`connect ${code} 127.0.0.1:443`), { code });
  return new TypeError("fetch failed", { cause });
}

let fetchMock: FetchMock;

/** Run `promise` to completion while fake timers fire every pending retry delay. */
async function settle<T>(promise: Promise<T>): Promise<T | unknown> {
  const outcome = promise.catch((e: unknown) => e);
  await vi.runAllTimersAsync();
  return outcome;
}

function methods(): string[] {
  return fetchMock.mock.calls.map(
    (c) => `${c[1]?.method ?? "GET"} ${new URL(String(c[0])).pathname}`,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ ok: true }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const client = (config: { maxRetries?: number; timeoutMs?: number } = {}) =>
  new PixelhookClient({ apiKey: API_KEY, timeoutMs: 0, ...config });

describe("maxRetries option", () => {
  it.each([-1, 1.5, Number.NaN])("rejects maxRetries %s", (maxRetries) => {
    expect(() => new PixelhookClient({ apiKey: API_KEY, maxRetries })).toThrow(/maxRetries/);
  });

  it("defaults to 2 retries (3 attempts)", async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ error: { message: "down" } }, 503));
    const err = await settle(client().capabilities());
    expect(err).toMatchObject({ status: 503, message: "down" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("maxRetries: 0 sends a single request", async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ error: { message: "down" } }, 503));
    const err = await settle(client({ maxRetries: 0 }).capabilities());
    expect(err).toBeInstanceOf(PixelhookError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("wait limit", () => {
  it("does not sleep past timeoutMs for a Retry-After", async () => {
    fetchMock.mockImplementation(async () => jsonResponse({}, 429, { "Retry-After": "6" }));
    const started = Date.now();
    const err = await settle(client().waitForCapture("cap_1", { timeoutMs: 1000 }));
    expect(err).toMatchObject({ code: "JOB_TIMEOUT", status: 0 });
    expect(Date.now() - started).toBeLessThanOrEqual(1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("aborts a poll that hangs past timeoutMs", async () => {
    vi.useRealTimers();
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    await expect(
      client({ maxRetries: 0 }).waitForCapture("cap_1", { timeoutMs: 30 }),
    ).rejects.toMatchObject({ code: "JOB_TIMEOUT" });
  });

  it("still polls once with timeoutMs: 0, and accepts Infinity", async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({ capture: { id: "cap_1", status: "completed" } }),
    );
    for (const timeoutMs of [0, Infinity]) {
      await expect(client().waitForCapture("cap_1", { timeoutMs })).resolves.toMatchObject({
        id: "cap_1",
      });
    }
  });
});

describe("Retry-After and backoff", () => {
  it("honors Retry-After seconds on a 429, then succeeds", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: "RATE_LIMITED", message: "slow down" } }, 429, {
          "Retry-After": "2",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ id: "cap_1", status: "queued", statusUrl: "/api/v1/captures/cap_1" }, 202),
      );
    const pending = client().submitCapture({ url: "https://example.com" });
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toMatchObject({ id: "cap_1" });
    expect(methods()).toEqual(["POST /api/v1/captures", "POST /api/v1/captures"]);
    // The retried POST carries the same body.
    expect(fetchMock.mock.calls[1][1]?.body).toBe(fetchMock.mock.calls[0][1]?.body);
  });

  it("honors Retry-After as an HTTP date", async () => {
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    fetchMock.mockResolvedValueOnce(
      jsonResponse({}, 503, { "Retry-After": "Thu, 01 Jan 2026 00:00:05 GMT" }),
    );
    const pending = client().capabilities();
    await vi.advanceTimersByTimeAsync(4999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual({ ok: true });
  });

  it("caps Retry-After at 60 seconds", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 429, { "Retry-After": "3600" }));
    const pending = client().capabilities();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual({ ok: true });
  });

  it("backs off exponentially without Retry-After (500 ms, 1 s, 2 s + jitter)", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    fetchMock.mockImplementation(async () => jsonResponse({}, 502));
    const pending = client({ maxRetries: 3 })
      .capabilities()
      .catch((e: unknown) => e);
    const callsAt = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      return fetchMock.mock.calls.length;
    };
    expect(await callsAt(0)).toBe(1);
    expect(await callsAt(499)).toBe(1);
    expect(await callsAt(1)).toBe(2);
    expect(await callsAt(999)).toBe(2);
    expect(await callsAt(1)).toBe(3);
    expect(await callsAt(1999)).toBe(3);
    expect(await callsAt(1)).toBe(4);
    await expect(pending).resolves.toMatchObject({ status: 502 });
  });

  it("adds at most 250 ms of jitter", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.999);
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 500));
    const pending = client().capabilities();
    await vi.advanceTimersByTimeAsync(740);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10);
    await expect(pending).resolves.toEqual({ ok: true });
  });
});

describe("GET / DELETE retry rules", () => {
  it.each([408, 429, 500, 502, 503, 504])("retries a GET on HTTP %i", async (status) => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, status));
    await expect(settle(client().capabilities())).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([400, 401, 403, 404, 409, 422, 501])(
    "does not retry a GET on HTTP %i",
    async (status) => {
      fetchMock.mockResolvedValueOnce(jsonResponse({}, status));
      await expect(settle(client().capabilities())).resolves.toMatchObject({ status });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it("retries a DELETE on 503", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 503));
    await expect(settle(client().deleteFlow("flow_1"))).resolves.toEqual({ ok: true });
    expect(methods()).toEqual(["DELETE /api/v1/flows/flow_1", "DELETE /api/v1/flows/flow_1"]);
  });

  const gone = () =>
    jsonResponse({ error: { code: "CAPTURE_NOT_FOUND", message: "Capture not found." } }, 404);

  it.each<[string, (c: PixelhookClient) => Promise<unknown>]>([
    ["deletedCaptureId", (c) => c.deleteCapture("x 1")],
    ["deletedFlowId", (c) => c.deleteFlow("x 1")],
    ["deletedAuditId", (c) => c.deleteAudit("x 1")],
    ["deletedComparisonId", (c) => c.deleteComparison("x 1")],
    ["deletedPresetId", (c) => c.deletePreset("x 1")],
  ])("a DELETE whose first response was lost succeeds (%s)", async (key, call) => {
    fetchMock.mockRejectedValueOnce(fetchFailed("ECONNRESET")).mockResolvedValueOnce(gone());
    await expect(settle(call(client()))).resolves.toEqual({ ok: true, [key]: "x 1" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each<[string, () => void]>([
    ["at the first attempt", () => {}],
    ["after a 429", () => fetchMock.mockResolvedValueOnce(jsonResponse({}, 429))],
    [
      "after a refused connection",
      () => fetchMock.mockRejectedValueOnce(fetchFailed("ECONNREFUSED")),
    ],
  ])("a DELETE of a missing item still rejects %s", async (_name, first) => {
    first();
    fetchMock.mockResolvedValueOnce(gone());
    await expect(settle(client().deleteCapture("cap_1"))).resolves.toMatchObject({
      status: 404,
      code: "CAPTURE_NOT_FOUND",
    });
  });

  it("does not take a proxy's 404 for a deleted item", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({}, 502))
      .mockResolvedValueOnce(jsonResponse({ code: 404, message: "Application not found" }, 404));
    await expect(settle(client().deleteCapture("cap_1"))).resolves.toMatchObject({ status: 404 });
  });

  it.each(["ECONNRESET", "ECONNREFUSED", "UND_ERR_SOCKET"])(
    "retries a GET on a network error (%s)",
    async (code) => {
      fetchMock.mockRejectedValueOnce(fetchFailed(code));
      await expect(settle(client().capabilities())).resolves.toEqual({ ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it("retries a GET when the body breaks off", async () => {
    const broken = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError("terminated"));
        },
      }),
      { status: 200 },
    );
    fetchMock.mockResolvedValueOnce(broken);
    await expect(settle(client().capabilities())).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("surfaces PixelhookConnectionError with attempts and cause once retries are used up", async () => {
    const failure = fetchFailed("ECONNRESET");
    fetchMock.mockRejectedValue(failure);
    const err = (await settle(client().capabilities())) as PixelhookConnectionError;
    expect(err).toBeInstanceOf(PixelhookConnectionError);
    expect(err).toMatchObject({
      code: "CONNECTION_ERROR",
      phase: "request",
      attempts: 3,
      status: 0,
    });
    expect(err.cause).toBe(failure);
  });

  it("reports phase 'response' when the body breaks off", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError("terminated"));
            },
          }),
          { status: 200 },
        ),
    );
    const err = await settle(client({ maxRetries: 1 }).capabilities());
    expect(err).toBeInstanceOf(PixelhookConnectionError);
    expect(err).toMatchObject({ phase: "response", attempts: 2 });
  });

  it("retries a GET that timed out", async () => {
    vi.useRealTimers();
    let calls = 0;
    fetchMock.mockImplementation((_url, init) => {
      calls += 1;
      if (calls > 1) return Promise.resolve(jsonResponse({ ok: true }));
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    });
    vi.spyOn(Math, "random").mockReturnValue(0);
    const c = new PixelhookClient({ apiKey: API_KEY, timeoutMs: 20, maxRetries: 1 });
    await expect(c.capabilities()).resolves.toEqual({ ok: true });
    expect(calls).toBe(2);
  });

  it("downloadArtifact retries a 502", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("bad gateway", { status: 502 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    const out = (await settle(client().downloadArtifact("cap_1"))) as Uint8Array;
    expect(Array.from(out)).toEqual([1, 2, 3]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("polling helpers retry their GETs", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ id: "cap_1", status: "queued", statusUrl: "/api/v1/captures/cap_1" }, 202),
      )
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockRejectedValueOnce(fetchFailed("ECONNRESET"))
      .mockResolvedValueOnce(jsonResponse({ capture: { id: "cap_1", status: "completed" } }));
    const record = await settle(client().capture({ url: "https://a.com" }, { intervalMs: 1 }));
    expect(record).toMatchObject({ id: "cap_1", status: "completed" });
    expect(methods()).toEqual([
      "POST /api/v1/captures",
      "GET /api/v1/captures/cap_1",
      "GET /api/v1/captures/cap_1",
      "GET /api/v1/captures/cap_1",
    ]);
  });
});

// translateInstruction is a POST without an Idempotency-Key: the conservative rules apply.
describe("POST / PATCH / PUT retry rules (no Idempotency-Key)", () => {
  it("retries a POST on 429 without Retry-After", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 429));
    await expect(settle(client().translateInstruction("full page"))).resolves.toEqual({
      ok: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries a POST on 503 only with Retry-After", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { message: "busy" } }, 503));
    await expect(settle(client().translateInstruction("full page"))).resolves.toMatchObject({
      status: 503,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 503, { "Retry-After": "1" }));
    await expect(settle(client().translateInstruction("full page"))).resolves.toEqual({
      ok: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([408, 500, 502, 504])("never retries a POST on HTTP %i", async (status) => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, status, { "Retry-After": "1" }));
    await expect(settle(client().translateInstruction("full page"))).resolves.toMatchObject({
      status,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry a PATCH on 500", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 500));
    await settle(client().updateFlow("flow_1", { name: "x" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["ECONNRESET", "UND_ERR_SOCKET", "EPIPE"])(
    "never retries a POST on %s (it may have been processed)",
    async (code) => {
      const failure = fetchFailed(code);
      fetchMock.mockRejectedValue(failure);
      const err = (await settle(
        client().translateInstruction("full page"),
      )) as PixelhookConnectionError;
      expect(err).toBeInstanceOf(PixelhookConnectionError);
      expect(err).toMatchObject({ phase: "request", attempts: 1 });
      expect(err.cause).toBe(failure);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it("never retries a POST on a fetch failure without a code", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const err = await settle(client().translateInstruction("full page"));
    expect(err).toBeInstanceOf(PixelhookConnectionError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"])(
    "retries a POST on %s (the request was never sent)",
    async (code) => {
      fetchMock.mockRejectedValueOnce(fetchFailed(code));
      await expect(settle(client().translateInstruction("full page"))).resolves.toEqual({
        ok: true,
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it("detects ECONNREFUSED inside an AggregateError (happy eyeballs)", async () => {
    const aggregate = Object.assign(
      new AggregateError([
        Object.assign(new Error("connect ECONNREFUSED ::1:443"), { code: "ECONNREFUSED" }),
        Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:443"), { code: "ECONNREFUSED" }),
      ]),
      {},
    );
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed", { cause: aggregate }));
    await expect(settle(client().translateInstruction("full page"))).resolves.toEqual({
      ok: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("never retries a POST that timed out", async () => {
    vi.useRealTimers();
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const c = new PixelhookClient({ apiKey: API_KEY, timeoutMs: 20, maxRetries: 2 });
    await expect(c.translateInstruction("full page")).rejects.toMatchObject({
      code: "TIMEOUT",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never retries a POST whose response body breaks off", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError("terminated"));
            },
          }),
          { status: 202 },
        ),
    );
    const err = await settle(client().translateInstruction("full page"));
    expect(err).toBeInstanceOf(PixelhookConnectionError);
    expect(err).toMatchObject({ phase: "response", attempts: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("job submissions send an Idempotency-Key and retry safely", () => {
  const keyOf = (call: number) =>
    new Headers(fetchMock.mock.calls[call][1]?.headers as Record<string, string>).get(
      "Idempotency-Key",
    );

  it("generates one key per call and reuses it on every retry", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({}, 502))
      .mockRejectedValueOnce(fetchFailed("ECONNRESET"))
      .mockResolvedValueOnce(jsonResponse({ id: "cap_1", status: "queued" }, 202));
    await expect(settle(client().submitCapture({ url: "https://a.com" }))).resolves.toMatchObject({
      id: "cap_1",
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const key = keyOf(0);
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(keyOf(1)).toBe(key);
    expect(keyOf(2)).toBe(key);

    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: "cap_2" }, 202));
    await settle(client().submitCapture({ url: "https://a.com" }));
    expect(keyOf(0)).not.toBe(key);
  });

  it("uses a caller-supplied key", async () => {
    await settle(client().submitCapture({ url: "https://a.com" }, { idempotencyKey: "order-42" }));
    expect(keyOf(0)).toBe("order-42");
    fetchMock.mockClear();
    await settle(client().captureBatch({ urls: ["https://a.com"] }, { idempotencyKey: "b-1" }));
    expect(keyOf(0)).toBe("b-1");
  });

  it("retries a POST that timed out, with the same key", async () => {
    vi.useRealTimers();
    let calls = 0;
    fetchMock.mockImplementation((_url, init) => {
      calls += 1;
      if (calls > 1) return Promise.resolve(jsonResponse({ id: "aud_1" }, 202));
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    });
    const c = new PixelhookClient({ apiKey: API_KEY, timeoutMs: 20, maxRetries: 1 });
    await expect(c.submitAudit({ url: "https://a.com" })).resolves.toMatchObject({ id: "aud_1" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(keyOf(1)).toBe(keyOf(0));
  });

  it("retries 409 IDEMPOTENCY_KEY_IN_USE (with Retry-After) until the first response is ready", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: "IDEMPOTENCY_KEY_IN_USE", message: "busy" } }, 409, {
          "Retry-After": "1",
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ id: "cmp_1" }, 202, { "Idempotent-Replayed": "true" }));
    await expect(
      settle(client().submitComparison({ url: "https://a.com" })),
    ).resolves.toMatchObject({
      id: "cmp_1",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry a 409 without Retry-After, or a 422 IDEMPOTENCY_KEY_REUSED", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { code: "STORAGE_UNAVAILABLE" } }, 409));
    await settle(client().submitCapture({ url: "https://a.com" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { code: "IDEMPOTENCY_KEY_REUSED", message: "reused" } }, 422),
    );
    const err = await settle(client().submitCapture({ url: "https://a.com" }));
    expect(err).toMatchObject({ status: 422, code: "IDEMPOTENCY_KEY_REUSED" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("flow runs and the waiting helpers pass the key through", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: "run_1", status: "queued" }, 202))
      .mockResolvedValueOnce(
        jsonResponse({ run: { id: "run_1", status: "completed" }, captures: [] }),
      );
    await settle(client().runFlow("flow_1", { idempotencyKey: "nightly-2026-12-16" }));
    expect(methods()[0]).toBe("POST /api/v1/flows/flow_1/run");
    expect(keyOf(0)).toBe("nightly-2026-12-16");
  });

  it("other POSTs send no Idempotency-Key", async () => {
    await settle(client().translateInstruction("x"));
    expect(keyOf(0)).toBeNull();
  });
});

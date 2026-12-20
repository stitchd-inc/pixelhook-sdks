import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedRequest {
  method: string;
  url: string;
  path: string;
  query: Record<string, string>;
  headers: IncomingMessage["headers"];
  rawBody: string;
  body: unknown;
}

export type RouteHandler = (req: RecordedRequest, res: ServerResponse) => void | Promise<void>;

export interface FakeApi {
  baseUrl: string;
  port: number;
  requests: RecordedRequest[];
  /** Override the response for `METHOD /path` (path without query string). */
  on(method: string, path: string, handler: RouteHandler): void;
  close(): Promise<void>;
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

/**
 * A minimal in-process emulation of the Pixelhook REST contract:
 * - every `/api/v1/*` route requires `Authorization: Bearer <key>`;
 * - errors use `{ "error": { "code", "message" } }` envelopes;
 * - JSON bodies must carry `Content-Type: application/json`.
 */
export async function startFakeApi(
  options: { apiKey?: string; host?: string } = {},
): Promise<FakeApi> {
  const apiKey = options.apiKey ?? "ph_test_key";
  const host = options.host ?? "127.0.0.1";
  const requests: RecordedRequest[] = [];
  const overrides = new Map<string, RouteHandler>();
  // Jobs are asynchronous: a POST returns 202 and the GET that follows returns the finished job.
  let lastCaptureFormats: string[] = ["png"];
  let lastComparisonProfiles: string[] = [];

  // Response shapes mirror the Pixelhook API responses.
  // Request bodies are inspected through `requests`, never echoed back.
  const defaultRoutes: Array<[RegExp, string, RouteHandler]> = [
    [
      /^\/api\/v1\/captures$/,
      "POST",
      (r, res) => {
        const body = (r.body ?? {}) as {
          formats?: string[];
          deviceProfile?: string;
          webhookUrl?: string;
        };
        lastCaptureFormats = body.formats ?? ["png"];
        sendJson(res, 202, {
          id: "cap_1",
          status: "queued",
          statusUrl: "/api/v1/captures/cap_1",
          zeroRetention: false,
          estimatedCredits: 1,
          ...(body.webhookUrl ? { webhookUrl: body.webhookUrl } : {}),
        });
      },
    ],
    [/^\/api\/v1\/captures$/, "GET", (_r, res) => sendJson(res, 200, { captures: [] })],
    [
      /^\/api\/v1\/captures\/batch$/,
      "POST",
      (r, res) => {
        const urls = (r.body as { urls?: string[] })?.urls ?? [];
        sendJson(res, 202, {
          batchId: "bat_1",
          status: "queued",
          total: urls.length,
          statusUrl: "/api/v1/captures/batch/bat_1",
        });
      },
    ],
    [
      /^\/api\/v1\/captures\/batch\/([^/]+)$/,
      "GET",
      (r, res) =>
        sendJson(res, 200, {
          batch: {
            id: decodeURIComponent(r.path.split("/").pop()!),
            total: 0,
            completed: 0,
            failed: 0,
            status: "completed",
            items: [],
          },
        }),
    ],
    [
      /^\/api\/v1\/captures\/translate$/,
      "POST",
      (_r, res) =>
        sendJson(res, 200, {
          config: { formats: ["png"], colorScheme: "dark" },
          explanation: ["Dark mode"],
          estimatedCredits: 1,
        }),
    ],
    [
      /^\/api\/v1\/captures\/([^/]+)\/artifact$/,
      "GET",
      (r, res) => {
        const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, r.query.kind ? 1 : 0]);
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.end(bytes);
      },
    ],
    [
      /^\/api\/v1\/captures\/([^/]+)$/,
      "GET",
      (r, res) => {
        const id = decodeURIComponent(r.path.split("/").pop()!);
        if (id === "missing") {
          sendJson(res, 404, {
            error: { code: "CAPTURE_NOT_FOUND", message: "Capture not found" },
          });
          return;
        }
        if (id !== "cap_1") {
          sendJson(res, 200, { capture: { id, status: "completed" } });
          return;
        }
        sendJson(res, 200, {
          capture: {
            id,
            status: "completed",
            zeroRetention: false,
            creditsCharged: 1,
            durationMs: 1234,
            httpStatus: 200,
            pageTitle: "Example Domain",
            extractedJson: lastCaptureFormats.includes("markdown")
              ? { markdown: "# Example Domain" }
              : {},
            hasArtifact: lastCaptureFormats.includes("png"),
          },
        });
      },
    ],
    [
      /^\/api\/v1\/render\/sign$/,
      "POST",
      (_r, res) =>
        sendJson(res, 200, {
          signedUrl: "https://pixelhook.dev/api/v1/render?sig=x",
          relativePath: "/api/v1/render?sig=x",
          expiresAt: "2030-01-01T00:00:00.000Z",
          htmlEmbed:
            '<img src="https://pixelhook.dev/api/v1/render?sig=x" alt="Website screenshot" loading="lazy" />',
        }),
    ],
    [/^\/api\/v1\/flows$/, "GET", (_r, res) => sendJson(res, 200, { flows: [] })],
    [
      /^\/api\/v1\/flows$/,
      "POST",
      (r, res) => sendJson(res, 201, { flow: { id: "flow_1", ...(r.body as object) } }),
    ],
    [
      /^\/api\/v1\/flows\/([^/]+)$/,
      "PATCH",
      (r, res) => sendJson(res, 200, { flow: { id: "flow_1", ...(r.body as object) } }),
    ],
    [
      /^\/api\/v1\/flows\/([^/]+)$/,
      "DELETE",
      (r, res) =>
        sendJson(res, 200, {
          ok: true,
          deletedFlowId: decodeURIComponent(r.path.split("/").pop()!),
        }),
    ],
    [
      /^\/api\/v1\/flows\/([^/]+)\/run$/,
      "POST",
      (r, res) =>
        sendJson(res, 202, {
          id: "run_1",
          status: "queued",
          statusUrl: `/api/v1/flows/${r.path.split("/")[4]}/runs/run_1`,
        }),
    ],
    [
      /^\/api\/v1\/flows\/([^/]+)\/runs\/([^/]+)$/,
      "GET",
      (r, res) =>
        sendJson(res, 200, {
          run: {
            id: decodeURIComponent(r.path.split("/").pop()!),
            flowId: decodeURIComponent(r.path.split("/")[4]),
            status: "completed",
            pagesCaptured: 1,
            creditsCharged: 1,
            errorMessage: null,
            startedAt: "2030-01-01T00:00:00.000Z",
            completedAt: "2030-01-01T00:00:05.000Z",
          },
          captures: [],
        }),
    ],
    [
      /^\/api\/v1\/flows\/([^/]+)\/runs$/,
      "GET",
      (_r, res) =>
        sendJson(res, 200, {
          runs: [],
          captures: [],
          metrics: { totalRuns: 0, completedRuns: 0, failedRuns: 0 },
        }),
    ],
    [
      /^\/api\/v1\/runs$/,
      "GET",
      (r, res) =>
        sendJson(res, 200, {
          runs: [],
          summary: { totalRuns: 0, succeededRuns: 0, failedRuns: 0, runningRuns: 0 },
          total: 0,
          limit: Math.min(Number(r.query.limit ?? 50), 200),
          offset: Number(r.query.offset ?? 0),
        }),
    ],
    [
      /^\/api\/v1\/audits$/,
      "POST",
      (_r, res) =>
        sendJson(res, 202, {
          id: "aud_1",
          status: "queued",
          statusUrl: "/api/v1/audits/aud_1",
          estimatedCredits: 2,
        }),
    ],
    [
      /^\/api\/v1\/audits\/([^/]+)$/,
      "GET",
      (r, res) =>
        sendJson(res, 200, {
          audit: {
            id: decodeURIComponent(r.path.split("/").pop()!),
            status: "completed",
            targetUrl: "https://a.com",
            creditsCharged: 2,
            scores: { performance: 90 },
            findings: [],
          },
        }),
    ],
    [
      /^\/api\/v1\/comparisons$/,
      "POST",
      (r, res) => {
        lastComparisonProfiles = ((r.body ?? {}) as { profiles?: string[] }).profiles ?? [];
        sendJson(res, 202, {
          id: "cmp_1",
          status: "queued",
          statusUrl: "/api/v1/comparisons/cmp_1",
          zeroRetention: false,
          estimatedCredits: lastComparisonProfiles.length,
        });
      },
    ],
    [
      /^\/api\/v1\/comparisons\/([^/]+)$/,
      "GET",
      (r, res) => {
        const profiles = lastComparisonProfiles;
        sendJson(res, 200, {
          comparison: {
            id: decodeURIComponent(r.path.split("/").pop()!),
            status: "completed",
            url: "https://a.com",
            zeroRetention: false,
            creditsCharged: profiles.length,
            summary: {
              profilesCompared: profiles.length,
              succeeded: profiles.length,
              textLengthDeltaMax: 0,
            },
            results: profiles.map((profile, idx) => ({
              profile,
              status: "completed",
              durationMs: 1000 + idx * 100,
              viewport: { width: 1440, height: 900 },
              pageTitle: "Example",
              textLength: 100,
              imageBase64: null,
              imageMime: null,
              contentParityPct: 100,
              latencyDeltaMs: idx * 100,
            })),
          },
        });
      },
    ],
    [
      /^\/api\/v1\/capabilities$/,
      "GET",
      (_r, res) =>
        sendJson(res, 200, {
          service: "Pixelhook Website Capture & Intelligence API",
          version: "1.0.0",
          formats: ["png", "pdf"],
        }),
    ],
  ];

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      void (async () => {
        const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
        const rawBody = Buffer.concat(chunks).toString("utf8");
        let body: unknown = undefined;
        if (rawBody) {
          try {
            body = JSON.parse(rawBody);
          } catch {
            body = rawBody;
          }
        }
        const recorded: RecordedRequest = {
          method: req.method ?? "GET",
          url: req.url ?? "/",
          path: url.pathname,
          query: Object.fromEntries(url.searchParams.entries()),
          headers: req.headers,
          rawBody,
          body,
        };
        requests.push(recorded);

        const override = overrides.get(`${recorded.method} ${recorded.path}`);
        if (override) {
          await override(recorded, res);
          return;
        }

        if (recorded.path.startsWith("/api/v1/")) {
          if (req.headers.authorization !== `Bearer ${apiKey}`) {
            sendJson(res, 401, { error: { code: "unauthorized", message: "Invalid API key" } });
            return;
          }
          if (rawBody && !String(req.headers["content-type"]).startsWith("application/json")) {
            sendJson(res, 415, {
              error: { code: "unsupported_media_type", message: "Expected JSON" },
            });
            return;
          }
        }

        const pathMatches = defaultRoutes.filter(([re]) => re.test(recorded.path));
        const route = pathMatches.find(([, m]) => m === recorded.method);
        if (route) {
          await route[2](recorded, res);
          return;
        }
        if (pathMatches.length > 0) {
          sendJson(res, 405, {
            error: { code: "method_not_allowed", message: "Method not allowed" },
          });
          return;
        }
        sendJson(res, 404, {
          error: { code: "not_found", message: `No route for ${recorded.path}` },
        });
      })();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const { port } = server.address() as AddressInfo;
  const hostForUrl = host.includes(":") ? `[${host}]` : host;

  return {
    baseUrl: `http://${hostForUrl}:${port}`,
    port,
    requests,
    on(method, path, handler) {
      overrides.set(`${method.toUpperCase()} ${path}`, handler);
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

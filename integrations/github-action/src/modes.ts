import type { CaptureFormat, CaptureOptions, CaptureRecord } from "@pixelhook/sdk";
import { PixelhookError } from "@pixelhook/sdk";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { baseName, OUTPUTS, saveCaptureFiles, uniqueName, writeJson } from "./files.js";
import type { Config, MinScore, ScoreCategory } from "./inputs.js";
import { type Client, isOk, type Result } from "./types.js";

export const CONCURRENCY = 3;

export interface ModeOutcome {
  results: Result[];
  /** Extra step outputs (run-id, run-status, audit-scores). */
  outputs: Record<string, string>;
  /** Threshold failures (min-score). They fail the step even with fail-on-error: false. */
  gateFailures: string[];
  /** Markdown added to the job summary under the results table. */
  details?: string;
}

/** Runs `fn` over `items`, at most `limit` at a time. Stops starting new items once `stop()` is true. */
export async function pool<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>,
  stop: () => boolean = () => false,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !stop()) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

function errorFields(err: unknown): Pick<Result, "status" | "creditsCharged" | "errorCode" | "errorMessage"> {
  if (err instanceof PixelhookError) {
    const body = (err.body ?? {}) as { status?: string; creditsCharged?: number };
    return {
      status: err.status === 422 && typeof body.status === "string" ? body.status : "error",
      creditsCharged: typeof body.creditsCharged === "number" ? body.creditsCharged : 0,
      errorCode: err.code ?? `HTTP_${err.status}`,
      errorMessage: err.message,
    };
  }
  return { status: "error", creditsCharged: 0, errorCode: "ACTION_ERROR", errorMessage: (err as Error)?.message ?? String(err) };
}

function errorId(err: unknown): string | null {
  const body = err instanceof PixelhookError ? (err.body as { id?: unknown } | undefined) : undefined;
  return typeof body?.id === "string" ? body.id : null;
}

/** One capture per URL x device profile, 3 at a time, files saved to output-dir. */
export async function runCaptures(client: Client, cfg: Config): Promise<ModeOutcome> {
  const used = new Set<string>();
  const jobs = cfg.urls.flatMap((url) =>
    cfg.deviceProfiles.map((device) => ({ url, device, base: uniqueName(baseName(url, device), used) })),
  );
  const results: Result[] = jobs.map(({ url, device }) => ({
    url,
    device,
    id: null,
    status: "skipped",
    files: [],
    creditsCharged: 0,
    errorCode: null,
  }));
  let failed = false;

  await pool(
    jobs.map((job, i) => ({ ...job, i })),
    CONCURRENCY,
    async ({ url, device, base, i }) => {
      const result = results[i];
      const options: CaptureOptions = {
        fullPage: cfg.fullPage,
        ...(cfg.waitForSelector ? { waitForSelector: cfg.waitForSelector } : {}),
        ...(cfg.preset ? { preset: cfg.preset } : {}),
        ...cfg.captureOptions,
        url,
        deviceProfile: device,
        formats: cfg.formats,
      };
      try {
        const record = await client.capture(options, { timeoutMs: cfg.timeoutMs });
        Object.assign(result, { id: record.id, status: record.status, creditsCharged: record.creditsCharged ?? 0 });
        result.files = await saveCaptureFiles(client, record, cfg.formats, cfg.outputDir, base);
      } catch (err) {
        if (result.id) {
          // The capture ran; saving a file failed.
          Object.assign(result, { errorCode: "DOWNLOAD_FAILED", errorMessage: (err as Error).message });
        } else {
          Object.assign(result, { id: errorId(err), ...errorFields(err) });
        }
      }
      if (!isOk(result)) failed = true;
    },
    () => failed && cfg.failOnError,
  );
  return { results, outputs: {}, gateFailures: [] };
}

const TEXT_FORMATS = new Set(Object.entries(OUTPUTS).filter(([, o]) => o.type === "text").map(([f]) => f));

/** Runs a Capture Flow, waits for the run, and saves the files of its captures. */
export async function runFlowMode(client: Client, cfg: Config): Promise<ModeOutcome> {
  const flowId = cfg.flowId!;
  let response: Awaited<ReturnType<Client["runFlow"]>>;
  try {
    response = await client.runFlow(flowId, { timeoutMs: cfg.timeoutMs });
  } catch (err) {
    return {
      results: [{ url: `flow:${flowId}`, device: "-", id: errorId(err), files: [], ...errorFields(err) }],
      outputs: { "run-status": "error" },
      gateFailures: [],
    };
  }
  const { run, captures } = response;
  const used = new Set<string>();
  const results: Result[] = [];
  for (const c of captures as Array<CaptureRecord & { formats?: CaptureFormat[]; deviceProfile?: string }>) {
    const url = c.targetUrl ?? `flow:${flowId}`;
    const device = c.deviceProfile ?? "-";
    const result: Result = {
      url,
      device,
      id: c.id,
      status: c.status,
      files: [],
      creditsCharged: c.creditsCharged ?? 0,
      errorCode: c.status === "completed" ? null : (c.errorCode ?? "CAPTURE_FAILED"),
      errorMessage: c.errorMessage ?? undefined,
    };
    if (result.status === "completed" && c.formats?.length) {
      try {
        let record: CaptureRecord = c;
        if (!c.extractedJson && c.formats.some((f) => TEXT_FORMATS.has(f))) {
          record = (await client.getCapture(c.id)).capture as CaptureRecord;
        }
        const base = uniqueName(c.targetUrl ? baseName(c.targetUrl, device) : `flow-${run.id}-${device}`, used);
        result.files = await saveCaptureFiles(client, record, c.formats, cfg.outputDir, base);
      } catch (err) {
        Object.assign(result, { errorCode: "DOWNLOAD_FAILED", errorMessage: (err as Error).message });
      }
    }
    results.push(result);
  }
  const runFile = await writeJson(cfg.outputDir, `flow-run-${String(run.id).replace(/[^\w-]/g, "-")}.json`, response);
  // The run row holds the rest of the run's credits, so the rows add up to run.creditsCharged.
  const capturesTotal = results.reduce((n, r) => n + r.creditsCharged, 0);
  results.unshift({
    url: `flow:${flowId}`,
    device: "-",
    id: String(run.id),
    status: String(run.status),
    files: [runFile],
    creditsCharged: Math.max(0, (run.creditsCharged ?? 0) - capturesTotal),
    errorCode: run.status === "completed" ? null : "FLOW_RUN_FAILED",
    errorMessage: run.errorMessage ?? undefined,
  });
  return { results, outputs: { "run-id": String(run.id), "run-status": String(run.status) }, gateFailures: [] };
}

/** The overall score is the rounded mean of the four category scores, as Pixelhook computes it. */
export function withOverall(scores: Record<string, number>): Record<string, number> {
  if (typeof scores.overall === "number") return scores;
  const parts = ["performance", "accessibility", "seo", "security"].map((k) => scores[k]);
  if (parts.some((v) => typeof v !== "number")) return scores;
  return { overall: Math.round(parts.reduce((a, b) => a + b, 0) / parts.length), ...scores };
}

/** Lists every score below its threshold, and every required score the report does not have. */
export function checkScores(scores: Record<string, number>, min: MinScore | undefined): string[] {
  if (!min) return [];
  const all = withOverall(scores);
  const required: Array<[string, number]> =
    "all" in min ? Object.keys(all).map((k) => [k, min.all]) : (Object.entries(min.categories) as Array<[ScoreCategory, number]>);
  const failures: string[] = [];
  for (const [key, threshold] of required) {
    const score = all[key];
    if (typeof score !== "number") failures.push(`${key} score is missing from the audit report`);
    else if (score < threshold) failures.push(`${key} score ${score} is below ${threshold}`);
  }
  if (required.length === 0) failures.push("the audit report has no scores");
  return failures;
}

export async function runAuditMode(client: Client, cfg: Config): Promise<ModeOutcome> {
  const url = cfg.url!;
  try {
    const report = await client.audit({ url }, { timeoutMs: cfg.timeoutMs });
    const scores = withOverall(report.scores ?? {});
    const file = await writeJson(cfg.outputDir, `${baseName(url, "audit")}.json`, report);
    const rows = Object.entries(scores).map(([k, v]) => `| ${k} | ${v} |`);
    return {
      results: [
        { url, device: "-", id: report.id, status: report.status, files: [file], creditsCharged: report.creditsCharged ?? 0, errorCode: null },
      ],
      outputs: { "audit-scores": JSON.stringify(scores) },
      gateFailures: checkScores(scores, cfg.minScore),
      details: rows.length ? ["### Audit scores", "", "| Score | Value |", "| --- | --- |", ...rows].join("\n") : undefined,
    };
  } catch (err) {
    return { results: [{ url, device: "-", id: errorId(err), files: [], ...errorFields(err) }], outputs: {}, gateFailures: [] };
  }
}

const IMAGE_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/avif": "avif" };

export async function runCompareMode(client: Client, cfg: Config): Promise<ModeOutcome> {
  const url = cfg.url!;
  const device = cfg.profiles.join(",");
  try {
    const cmp = await client.compare({ url, profiles: cfg.profiles }, { timeoutMs: cfg.timeoutMs });
    const files: string[] = [];
    await mkdir(cfg.outputDir, { recursive: true });
    for (const run of cmp.results) {
      if (!run.imageBase64) continue;
      const file = path.join(cfg.outputDir, `${baseName(url, run.profile)}.${IMAGE_EXT[run.imageMime ?? ""] ?? "png"}`);
      await writeFile(file, Buffer.from(run.imageBase64, "base64"));
      files.push(file);
    }
    const summary = { ...cmp, results: cmp.results.map(({ imageBase64: _drop, ...rest }) => rest) };
    files.push(await writeJson(cfg.outputDir, `${baseName(url, "comparison")}.json`, summary));
    const rows = cmp.results.map(
      (r) => `| ${r.profile} | ${r.status} | ${r.viewport?.width}x${r.viewport?.height} | ${r.contentParityPct}% | ${r.latencyDeltaMs} ms |`,
    );
    return {
      results: [
        { url, device, id: cmp.id, status: cmp.status ?? "completed", files, creditsCharged: cmp.creditsCharged ?? 0, errorCode: null },
      ],
      outputs: {},
      gateFailures: [],
      details: ["### Comparison", "", "| Profile | Status | Viewport | Content parity | Latency delta |", "| --- | --- | --- | --- | --- |", ...rows].join("\n"),
    };
  } catch (err) {
    return { results: [{ url, device, id: errorId(err), files: [], ...errorFields(err) }], outputs: {}, gateFailures: [] };
  }
}

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { PixelhookError } from "@pixelhook/sdk";
import { describe, expect, it } from "vitest";
import { checkScores, pool, runAuditMode, runCaptures, runCompareMode, runFlowMode, withOverall } from "../src/modes.js";
import { config, mockClient, tmp } from "./helpers.js";

const done = (id: string, credits = 1) => ({ id, status: "completed", creditsCharged: credits });

describe("pool", () => {
  it("runs at most `limit` tasks at once", async () => {
    let running = 0;
    let peak = 0;
    const seen: number[] = [];
    await pool([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      seen.push(n);
      running--;
    });
    expect(peak).toBe(3);
    expect(seen.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

describe("runCaptures", () => {
  it("captures every url x device and saves the files", async () => {
    const dir = tmp();
    const cfg = config({
      urls: "https://a.dev/pricing, https://b.dev",
      "device-profiles": "desktop\niphone_15_pro",
      formats: "png,markdown",
      "wait-for-selector": "#app",
      preset: "Mobile dark",
      "capture-options": '{"blockAdsAndBanners": true, "fullPage": false}',
      "output-dir": dir,
    });
    let n = 0;
    const client = mockClient({
      capture: async () => ({ ...done(`cap_${++n}`, 2), extractedJson: { markdown: "# Page" } }),
    });
    const { results } = await runCaptures(client, cfg);

    expect(results).toHaveLength(4);
    expect(results.every((r) => r.status === "completed" && r.errorCode === null && r.creditsCharged === 2)).toBe(true);
    expect(results.map((r) => `${r.url} ${r.device}`)).toEqual([
      "https://a.dev/pricing desktop",
      "https://a.dev/pricing iphone_15_pro",
      "https://b.dev/ desktop",
      "https://b.dev/ iphone_15_pro",
    ]);
    expect(results[0].files).toEqual([
      path.join(dir, "a.dev-pricing-desktop.png"),
      path.join(dir, "a.dev-pricing-desktop.md"),
    ]);
    expect(readFileSync(path.join(dir, "b.dev-home-iphone_15_pro.md"), "utf8")).toBe("# Page");
    expect(client.capture).toHaveBeenCalledWith(
      {
        url: "https://a.dev/pricing",
        deviceProfile: "desktop",
        formats: ["png", "markdown"],
        fullPage: false, // capture-options wins over full-page
        waitForSelector: "#app",
        preset: "Mobile dark",
        blockAdsAndBanners: true,
      },
      { timeoutMs: 300_000 },
    );
  });

  const failing = () => {
    let n = 0;
    return mockClient({
      capture: async ({ url }: { url: string }) => {
        n++;
        if (url.includes("broken")) {
          throw new PixelhookError("Selector #app not found", 422, "WAIT_FOR_SELECTOR_TIMEOUT", {
            id: `cap_${n}`,
            status: "failed",
            creditsCharged: 0,
          });
        }
        await new Promise((r) => setTimeout(r, 10));
        return done(`cap_${n}`);
      },
    });
  };
  const urls = ["https://broken.dev", ...Array.from({ length: 6 }, (_, i) => `https://ok${i}.dev`)].join("\n");

  it("keeps going after a failure with fail-on-error: false", async () => {
    const client = failing();
    const { results } = await runCaptures(client, config({ urls, "fail-on-error": "false", "output-dir": tmp() }));
    expect(client.capture).toHaveBeenCalledTimes(7);
    expect(results[0]).toMatchObject({
      status: "failed",
      id: "cap_1",
      errorCode: "WAIT_FOR_SELECTOR_TIMEOUT",
      errorMessage: "Selector #app not found",
      files: [],
    });
    expect(results.slice(1).every((r) => r.status === "completed" && r.files.length === 1)).toBe(true);
  });

  it("stops starting new captures after a failure with fail-on-error: true", async () => {
    const client = failing();
    const { results } = await runCaptures(client, config({ urls, "output-dir": tmp() }));
    // The first 3 start together; the failure stops the rest from starting.
    expect(client.capture).toHaveBeenCalledTimes(3);
    expect(results[0].status).toBe("failed");
    expect(results.filter((r) => r.status === "completed")).toHaveLength(2);
    expect(results.filter((r) => r.status === "skipped")).toHaveLength(4);
  });

  it("reports a failed download and connection errors", async () => {
    const client = mockClient({
      capture: async ({ url }: { url: string }) => {
        if (url.includes("down")) throw new PixelhookError("fetch failed", 0, "CONNECTION_ERROR");
        return done("cap_ok");
      },
      downloadArtifact: async () => {
        throw new PixelhookError("Not found", 404, "ARTIFACT_NOT_FOUND");
      },
    });
    const { results } = await runCaptures(client, config({ urls: "https://a.dev\nhttps://down.dev", "fail-on-error": "false", "output-dir": tmp() }));
    expect(results[0]).toMatchObject({ id: "cap_ok", status: "completed", errorCode: "DOWNLOAD_FAILED", creditsCharged: 1 });
    expect(results[1]).toMatchObject({ id: null, status: "error", errorCode: "CONNECTION_ERROR" });
  });
});

describe("audit threshold", () => {
  const scores = { performance: 90, accessibility: 70, seo: 100, security: 80 };

  it("computes the overall score as the rounded mean of the categories", () => {
    expect(withOverall(scores).overall).toBe(85);
    expect(withOverall({ overall: 50, seo: 10 }).overall).toBe(50);
    expect(withOverall({ seo: 10 })).toEqual({ seo: 10 });
  });

  it("checks one threshold against every score", () => {
    expect(checkScores(scores, undefined)).toEqual([]);
    expect(checkScores(scores, { all: 70 })).toEqual([]);
    expect(checkScores(scores, { all: 85 })).toEqual(["accessibility score 70 is below 85", "security score 80 is below 85"]);
  });

  it("checks only the given categories, and fails on missing scores", () => {
    expect(checkScores(scores, { categories: { overall: 85, seo: 95 } })).toEqual([]);
    expect(checkScores(scores, { categories: { overall: 86 } })).toEqual(["overall score 85 is below 86"]);
    expect(checkScores({ seo: 90 }, { categories: { performance: 50 } })).toEqual(["performance score is missing from the audit report"]);
    expect(checkScores({}, { all: 50 })).toEqual(["the audit report has no scores"]);
  });

  it("runs the audit, saves the report and returns gate failures", async () => {
    const dir = tmp();
    const client = mockClient({ audit: async () => ({ id: "aud_1", status: "completed", scores, creditsCharged: 3 }) });
    const out = await runAuditMode(client, config({ mode: "audit", url: "https://a.dev", "min-score": "accessibility=75", "output-dir": dir }));
    expect(out.results[0]).toMatchObject({ id: "aud_1", status: "completed", creditsCharged: 3, files: [path.join(dir, "a.dev-home-audit.json")] });
    expect(out.gateFailures).toEqual(["accessibility score 70 is below 75"]);
    expect(JSON.parse(out.outputs["audit-scores"])).toEqual({ overall: 85, ...scores });
    expect(out.details).toContain("| accessibility | 70 |");
  });
});

describe("runFlowMode", () => {
  it("saves the run and its capture files, and sets run outputs", async () => {
    const dir = tmp();
    const client = mockClient({
      runFlow: async () => ({
        run: { id: "run_1", flowId: "flow_1", status: "completed", pagesCaptured: 2, creditsCharged: 5, errorMessage: null, startedAt: "" },
        captures: [
          { id: "cap_a", status: "completed", targetUrl: "https://a.dev/cart", deviceProfile: "desktop", formats: ["png", "markdown"], creditsCharged: 2 },
          { id: "cap_b", status: "failed", targetUrl: "https://a.dev/pay", deviceProfile: "desktop", errorCode: "SELECTOR_MISSING", creditsCharged: 0 },
        ],
      }),
      getCapture: async () => ({ capture: { id: "cap_a", status: "completed", extractedJson: { markdown: "# Cart" } } }),
    });
    const out = await runFlowMode(client, config({ mode: "flow", "flow-id": "flow_1", "output-dir": dir }));
    expect(out.outputs).toEqual({ "run-id": "run_1", "run-status": "completed" });
    expect(out.results.map((r) => [r.id, r.status, r.errorCode, r.creditsCharged])).toEqual([
      ["run_1", "completed", null, 3],
      ["cap_a", "completed", null, 2],
      ["cap_b", "failed", "SELECTOR_MISSING", 0],
    ]);
    expect(out.results[1].files.map((f) => path.basename(f))).toEqual(["a.dev-cart-desktop.png", "a.dev-cart-desktop.md"]);
    expect(existsSync(path.join(dir, "flow-run-run_1.json"))).toBe(true);
  });

  it("reports a flow that could not start", async () => {
    const client = mockClient({ runFlow: async () => Promise.reject(new PixelhookError("Flow is paused", 409, "FLOW_PAUSED")) });
    const out = await runFlowMode(client, config({ mode: "flow", "flow-id": "flow_1", "output-dir": tmp() }));
    expect(out.results[0]).toMatchObject({ status: "error", errorCode: "FLOW_PAUSED" });
    expect(out.outputs["run-status"]).toBe("error");
  });
});

describe("runCompareMode", () => {
  it("writes one image per profile and a JSON summary without base64", async () => {
    const dir = tmp();
    const run = (profile: string) => ({
      profile,
      status: "completed",
      durationMs: 1,
      viewport: { width: 1, height: 1 },
      pageTitle: null,
      textLength: 1,
      imageBase64: Buffer.from("img").toString("base64"),
      imageMime: "image/jpeg",
      contentParityPct: 100,
      latencyDeltaMs: 0,
    });
    const client = mockClient({
      compare: async () => ({
        id: "cmp_1",
        status: "completed",
        url: "https://a.dev",
        zeroRetention: false,
        creditsCharged: 4,
        summary: { profilesCompared: 2, succeeded: 2, textLengthDeltaMax: 0 },
        results: [run("desktop"), run("pixel_8")],
      }),
    });
    const out = await runCompareMode(client, config({ mode: "compare", url: "https://a.dev", profiles: "desktop,pixel_8", "output-dir": dir }));
    expect(client.compare).toHaveBeenCalledWith({ url: "https://a.dev/", profiles: ["desktop", "pixel_8"] }, { timeoutMs: 300_000 });
    expect(out.results[0]).toMatchObject({ id: "cmp_1", device: "desktop,pixel_8", creditsCharged: 4 });
    expect(out.results[0].files.map((f) => path.basename(f))).toEqual([
      "a.dev-home-desktop.jpg",
      "a.dev-home-pixel_8.jpg",
      "a.dev-home-comparison.json",
    ]);
    expect(readFileSync(path.join(dir, "a.dev-home-comparison.json"), "utf8")).not.toContain("imageBase64");
  });
});

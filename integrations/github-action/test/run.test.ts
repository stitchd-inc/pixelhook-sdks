import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PixelhookError } from "@pixelhook/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Deps, type GitHubContext, run } from "../src/run.js";
import { mockClient, tmp } from "./helpers.js";

let dir: string;
let outputFile: string;
let summaryFile: string;
const savedEnv = { ...process.env };

function setInputs(inputs: Record<string, string>) {
  for (const [k, v] of Object.entries(inputs)) process.env[`INPUT_${k.toUpperCase()}`] = v;
}

/** Parses the GITHUB_OUTPUT file (name<<delimiter ... delimiter blocks). */
function outputs(): Record<string, string> {
  const text = readFileSync(outputFile, "utf8");
  const out: Record<string, string> = {};
  for (const m of text.matchAll(/^(.+?)<<(.+)\n([\s\S]*?)\n\2$/gm)) out[m[1]] = m[3];
  return out;
}

function deps(context: Partial<GitHubContext>, client = mockClient()) {
  const octokit = {
    paginate: vi.fn(async () => []),
    rest: {
      issues: {
        listComments: vi.fn(),
        createComment: vi.fn(async (_params: { issue_number: number; body: string }) => ({})),
        updateComment: vi.fn(async (_params: unknown) => ({})),
      },
    },
  };
  const d = {
    context: { eventName: "push", payload: {}, repo: { owner: "o", repo: "r" }, runId: 42, serverUrl: "https://github.com", ...context },
    createClient: vi.fn(() => client),
    uploadArtifact: vi.fn(async () => ({ id: 99 })),
    getOctokit: vi.fn(() => octokit),
  } satisfies Deps;
  return { ...d, octokit, client };
}

beforeEach(() => {
  dir = tmp();
  outputFile = path.join(dir, "output.txt");
  summaryFile = path.join(dir, "summary.md");
  writeFileSync(outputFile, "");
  writeFileSync(summaryFile, "");
  process.env.GITHUB_OUTPUT = outputFile;
  process.env.GITHUB_STEP_SUMMARY = summaryFile;
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
});

afterEach(() => {
  process.env = { ...savedEnv };
  process.exitCode = 0;
  vi.restoreAllMocks();
});

describe("run", () => {
  it("captures the deployment_status URL, uploads files, writes outputs and summary", async () => {
    setInputs({ "api-key": "phk_secret", "output-dir": path.join(dir, "shots"), "device-profiles": "desktop,pixel_8" });
    const client = mockClient({ capture: vi.fn(async () => ({ id: "cap_1", status: "completed", creditsCharged: 1 })) });
    const d = deps(
      {
        eventName: "deployment_status",
        payload: { deployment_status: { state: "success", environment_url: "https://preview-123.example.com/" } },
      },
      client,
    );
    await run(d);

    expect(process.exitCode).not.toBe(1);
    expect(client.capture).toHaveBeenCalledTimes(2);
    expect(client.capture.mock.calls[0][0]).toMatchObject({ url: "https://preview-123.example.com/", deviceProfile: "desktop" });
    expect(d.uploadArtifact).toHaveBeenCalledWith(
      "pixelhook-captures",
      [path.join(dir, "shots", "preview-123.example.com-home-desktop.png"), path.join(dir, "shots", "preview-123.example.com-home-pixel_8.png")],
      path.join(dir, "shots"),
    );
    const out = outputs();
    expect(JSON.parse(out["capture-ids"])).toEqual(["cap_1", "cap_1"]);
    expect(out["credits-charged"]).toBe("2");
    expect(out["output-dir"]).toBe(path.join(dir, "shots"));
    expect(JSON.parse(out.results)[1]).toEqual({
      url: "https://preview-123.example.com/",
      device: "pixel_8",
      id: "cap_1",
      status: "completed",
      files: [path.join(dir, "shots", "preview-123.example.com-home-pixel_8.png")],
      creditsCharged: 1,
      errorCode: null,
    });
    const summary = readFileSync(summaryFile, "utf8");
    expect(summary).toContain("2 of 2 succeeded");
    expect(summary).toContain("https://github.com/o/r/actions/runs/42/artifacts/99");
    expect(d.getOctokit).not.toHaveBeenCalled();
  });

  it("masks the api key and fails with a clear message on bad input", async () => {
    setInputs({ "api-key": "phk_secret", urls: "javascript:alert(1)" });
    const writes: string[] = [];
    vi.mocked(process.stdout.write).mockImplementation((s) => (writes.push(String(s)), true));
    await run(deps({}));
    expect(writes.join("")).toContain("::add-mask::phk_secret");
    expect(writes.join("")).toContain('::error::Input "urls" must use http or https');
    expect(process.exitCode).toBe(1);
  });

  it("posts a pull request comment and fails when a capture fails", async () => {
    setInputs({ "api-key": "k", urls: "https://a.dev", "output-dir": dir, "comment-on-pr": "true", "github-token": "ghs_x" });
    const client = mockClient({
      capture: async () => {
        throw new PixelhookError("Target returned HTTP 503", 422, "TARGET_HTTP_ERROR", { id: "cap_9", status: "failed" });
      },
    });
    const d = deps({ eventName: "pull_request", payload: { pull_request: { number: 7 } } }, client);
    await run(d);

    expect(d.getOctokit).toHaveBeenCalledWith("ghs_x");
    const call = d.octokit.rest.issues.createComment.mock.calls[0][0];
    expect(call.issue_number).toBe(7);
    expect(call.body).toContain("<!-- pixelhook-github-action:pixelhook-captures -->");
    expect(call.body).toContain("failed (TARGET_HTTP_ERROR)");
    expect(d.uploadArtifact).not.toHaveBeenCalled(); // no files
    expect(process.exitCode).toBe(1);
  });

  it("only warns with fail-on-error: false", async () => {
    setInputs({ "api-key": "k", urls: "https://a.dev", "output-dir": dir, "fail-on-error": "false" });
    const client = mockClient({ capture: async () => Promise.reject(new PixelhookError("No credits", 402, "INSUFFICIENT_CREDITS")) });
    await run(deps({}, client));
    expect(process.exitCode).not.toBe(1);
    expect(JSON.parse(outputs().results)[0]).toMatchObject({ status: "error", errorCode: "INSUFFICIENT_CREDITS" });
  });

  it("fails an audit below min-score even with fail-on-error: false", async () => {
    setInputs({ "api-key": "k", mode: "audit", url: "https://a.dev", "min-score": "90", "fail-on-error": "false", "output-dir": dir });
    const client = mockClient({
      audit: async () => ({ id: "aud_1", status: "completed", scores: { performance: 95, accessibility: 88, seo: 99, security: 91 } }),
    });
    const writes: string[] = [];
    vi.mocked(process.stdout.write).mockImplementation((s) => (writes.push(String(s)), true));
    await run(deps({}, client));
    expect(process.exitCode).toBe(1);
    expect(writes.join("")).toContain("Audit thresholds not met: accessibility score 88 is below 90");
    expect(JSON.parse(outputs()["audit-scores"]).overall).toBe(93);
  });

  it("does not fail the step when the pull request comment cannot be written", async () => {
    setInputs({ "api-key": "k", urls: "https://a.dev", "output-dir": dir, "comment-on-pr": "true", "github-token": "t" });
    const client = mockClient({ capture: async () => ({ id: "c", status: "completed", creditsCharged: 1 }) });
    const d = deps({ eventName: "pull_request", payload: { pull_request: { number: 3 } } }, client);
    d.octokit.paginate.mockRejectedValueOnce(new Error("Resource not accessible by integration"));
    await run(d);
    expect(process.exitCode).not.toBe(1);
  });
});

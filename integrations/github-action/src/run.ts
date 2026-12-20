import { mkdir } from "node:fs/promises";
import path from "node:path";
import * as core from "@actions/core";
import { PixelhookClient } from "@pixelhook/sdk";
import { deploymentState, deploymentUrl } from "./event.js";
import { type Config, parseInputs } from "./inputs.js";
import { type ModeOutcome, runAuditMode, runCaptures, runCompareMode, runFlowMode } from "./modes.js";
import { type CommentApi, commentBody, commentMarker, type ReportLinks, summaryMarkdown, totalCredits, upsertComment } from "./report.js";
import { type Client, isOk } from "./types.js";

export interface GitHubContext {
  eventName: string;
  payload: { pull_request?: { number: number }; [key: string]: unknown };
  repo: { owner: string; repo: string };
  runId: number;
  serverUrl: string;
}

/** Everything that talks to GitHub or Pixelhook, so tests can replace it. */
export interface Deps {
  context: GitHubContext;
  createClient: (cfg: Config) => Client;
  uploadArtifact: (name: string, files: string[], rootDir: string) => Promise<{ id?: number }>;
  getOctokit: (token: string) => CommentApi;
}

const MODES: Record<Config["mode"], (client: Client, cfg: Config) => Promise<ModeOutcome>> = {
  capture: runCaptures,
  flow: runFlowMode,
  audit: runAuditMode,
  compare: runCompareMode,
};

export const defaultClient = (cfg: Config): Client =>
  new PixelhookClient({ apiKey: cfg.apiKey, baseUrl: cfg.baseUrl });

/** The workflow run URL; undefined outside Actions (context.repo throws without GITHUB_REPOSITORY). */
function runUrlOf(c: GitHubContext): string | undefined {
  try {
    return `${c.serverUrl}/${c.repo.owner}/${c.repo.repo}/actions/runs/${c.runId}`;
  } catch {
    return undefined;
  }
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function run(deps: Deps): Promise<void> {
  const apiKey = core.getInput("api-key");
  if (apiKey) core.setSecret(apiKey);
  try {
    await runAction(deps);
  } catch (err) {
    core.setFailed(message(err));
  }
}

async function runAction({ context, createClient, uploadArtifact, getOctokit }: Deps): Promise<void> {
  const eventUrl = deploymentUrl(context.eventName, context.payload);
  const state = deploymentState(context.eventName, context.payload);
  if (state && state !== "success") core.warning(`The deployment status is "${state}", not "success".`);
  const cfg = parseInputs((name) => core.getInput(name), eventUrl);

  await mkdir(cfg.outputDir, { recursive: true });
  core.info(`Pixelhook ${cfg.mode}: starting.`);
  const outcome = await MODES[cfg.mode](createClient(cfg), cfg);
  const { results, gateFailures } = outcome;
  const failures = results.filter((r) => !isOk(r) && r.status !== "skipped");
  for (const r of results) {
    const line = `${r.url} [${r.device}]: ${r.status}${r.errorCode ? ` ${r.errorCode}` : ""}${r.errorMessage ? ` - ${r.errorMessage}` : ""}`;
    if (isOk(r)) core.info(line);
    else if (r.status === "skipped") core.info(`${line} (not started after an earlier failure)`);
    else core.error(line);
  }

  const runUrl = runUrlOf(context);
  const links: ReportLinks = { runUrl, artifactName: cfg.artifactName };
  const files = results.flatMap((r) => r.files);
  let uploadError: string | undefined;
  if (cfg.uploadArtifact && files.length) {
    try {
      const root = path.resolve(cfg.outputDir);
      const { id } = await uploadArtifact(cfg.artifactName, files.map((f) => path.resolve(f)), root);
      if (id && runUrl) links.artifactUrl = `${runUrl}/artifacts/${id}`;
    } catch (err) {
      uploadError = `Artifact upload failed: ${message(err)} (with a matrix, give each job its own artifact-name).`;
      core.error(uploadError);
    }
  }

  core.setOutput("capture-ids", JSON.stringify(results.map((r) => r.id).filter(Boolean)));
  core.setOutput("results", JSON.stringify(results.map(({ errorMessage: _m, ...r }) => r)));
  core.setOutput("output-dir", cfg.outputDir);
  core.setOutput("credits-charged", String(totalCredits(results)));
  for (const [key, value] of Object.entries(outcome.outputs)) core.setOutput(key, value);

  if (process.env.GITHUB_STEP_SUMMARY) {
    await core.summary.addRaw(summaryMarkdown(cfg.mode, results, links, outcome.details, gateFailures)).write();
  }

  const prNumber = context.payload.pull_request?.number;
  if (cfg.commentOnPr && context.eventName === "pull_request" && prNumber) {
    try {
      const marker = commentMarker(cfg.artifactName);
      const body = commentBody(marker, cfg.mode, results, links, gateFailures);
      const action = await upsertComment(getOctokit(cfg.githubToken), { ...context.repo, issue_number: prNumber }, marker, body);
      core.info(`Pull request comment ${action}.`);
    } catch (err) {
      // Pull requests from forks get a read-only token: report it, but do not fail the captures.
      core.warning(`Could not comment on the pull request: ${message(err)}. It needs "pull-requests: write".`);
    }
  }

  const problems = [
    ...(failures.length ? [`${failures.length} of ${results.length} Pixelhook jobs failed.`] : []),
    ...(uploadError ? [uploadError] : []),
  ];
  if (gateFailures.length) {
    core.setFailed(`Audit thresholds not met: ${gateFailures.join("; ")}.${problems.length ? ` ${problems.join(" ")}` : ""}`);
  } else if (problems.length) {
    if (cfg.failOnError) core.setFailed(problems.join(" "));
    else core.warning(`${problems.join(" ")} Continuing because fail-on-error is false.`);
  }
}

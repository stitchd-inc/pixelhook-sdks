import { describe, expect, it, vi } from "vitest";
import { commentBody, commentMarker, resultsTable, summaryMarkdown, upsertComment } from "../src/report.js";
import type { Result } from "../src/types.js";

const results: Result[] = [
  { url: "https://a.dev/", device: "desktop", id: "cap_1", status: "completed", files: ["out/a.dev-home-desktop.png"], creditsCharged: 2, errorCode: null },
  { url: "https://b.dev/|x", device: "pixel_8", id: "cap_2", status: "failed", files: [], creditsCharged: 0, errorCode: "TARGET_HTTP_ERROR", errorMessage: "HTTP 500\n<b>" },
];
const links = { runUrl: "https://github.com/o/r/actions/runs/7", artifactUrl: "https://github.com/o/r/actions/runs/7/artifacts/9", artifactName: "shots" };

describe("report", () => {
  it("renders a results table with escaped cells", () => {
    const table = resultsTable(results);
    expect(table).toContain("| https://a.dev/ | desktop | completed | 2 | a.dev-home-desktop.png |");
    expect(table).toContain("| https://b.dev/\\|x | pixel_8 | failed (TARGET_HTTP_ERROR) | 0 |  |");
  });

  it("renders the job summary with totals, errors and links", () => {
    const md = summaryMarkdown("capture", results, links);
    expect(md).toContain("1 of 2 succeeded. Credits charged: 2.");
    expect(md).toContain("- https://b.dev/\\|x (pixel_8): HTTP 500 &lt;b&gt;");
    expect(md).toContain("Files: [shots](https://github.com/o/r/actions/runs/7/artifacts/9)");
  });

  it("renders a comment with the marker and no images", () => {
    const body = commentBody(commentMarker("shots"), "capture", results, links, ["seo score 50 is below 80"]);
    expect(body.startsWith("<!-- pixelhook-github-action:shots -->\n")).toBe(true);
    expect(body).toContain("| Page | Device | Status | Credits |");
    expect(body).toContain("- Failed: seo score 50 is below 80");
    expect(body).not.toMatch(/base64|<img/);
  });
});

describe("upsertComment", () => {
  const target = { owner: "o", repo: "r", issue_number: 12 };
  const octokit = (comments: Array<{ id: number; body?: string | null }>) => {
    const listComments = vi.fn();
    return {
      paginate: vi.fn(async () => comments),
      rest: { issues: { listComments, createComment: vi.fn(async () => ({})), updateComment: vi.fn(async () => ({})) } },
    };
  };

  it("creates a comment when none has the marker", async () => {
    const api = octokit([{ id: 1, body: "LGTM" }, { id: 2, body: null }]);
    expect(await upsertComment(api, target, "<!-- m -->", "body")).toBe("created");
    expect(api.paginate).toHaveBeenCalledWith(api.rest.issues.listComments, { ...target, per_page: 100 });
    expect(api.rest.issues.createComment).toHaveBeenCalledWith({ ...target, body: "body" });
    expect(api.rest.issues.updateComment).not.toHaveBeenCalled();
  });

  it("updates the comment that has the marker", async () => {
    const api = octokit([{ id: 1, body: "LGTM" }, { id: 5, body: "<!-- m -->\nold" }]);
    expect(await upsertComment(api, target, "<!-- m -->", "new")).toBe("updated");
    expect(api.rest.issues.updateComment).toHaveBeenCalledWith({ owner: "o", repo: "r", comment_id: 5, body: "new" });
    expect(api.rest.issues.createComment).not.toHaveBeenCalled();
  });
});

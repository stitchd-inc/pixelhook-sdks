import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { baseName, saveCaptureFiles, uniqueName } from "../src/files.js";
import { mockClient, tmp } from "./helpers.js";

describe("baseName", () => {
  it("builds <host>-<path-slug>-<device>", () => {
    expect(baseName("https://example.com/", "desktop")).toBe("example.com-home-desktop");
    expect(baseName("https://Example.com/Pricing/Teams", "iphone_15_pro")).toBe("example.com-pricing-teams-iphone_15_pro");
    expect(baseName("http://localhost:3000/a b/?q=1&x=../../etc", "laptop")).toBe("localhost-3000-a-20b-q-1-x-..-..-etc-laptop");
  });
  it("never produces path separators and stays short", () => {
    const name = baseName(`https://a.dev/${"x/".repeat(200)}`, "desktop");
    expect(name).not.toMatch(/[\\/]/);
    expect(name.length).toBeLessThan(110);
  });
});

describe("uniqueName", () => {
  it("adds a counter on collisions", () => {
    const used = new Set<string>();
    expect([uniqueName("a", used), uniqueName("a", used), uniqueName("a", used)]).toEqual(["a", "a-2", "a-3"]);
  });
});

describe("saveCaptureFiles", () => {
  it("downloads binaries and writes text outputs with the right extensions", async () => {
    const dir = tmp();
    const client = mockClient();
    const files = await saveCaptureFiles(
      client,
      { id: "cap_1", status: "completed", extractedJson: { markdown: "# Hi", metadata: { title: "Hi" } } },
      ["png", "pdf", "markdown", "metadata", "text"],
      dir,
      "a.dev-home-desktop",
    );
    expect(files.map((f) => path.basename(f))).toEqual([
      "a.dev-home-desktop.png",
      "a.dev-home-desktop.pdf",
      "a.dev-home-desktop.md",
      "a.dev-home-desktop.metadata.json",
    ]);
    expect(client.downloadArtifact).toHaveBeenNthCalledWith(1, "cap_1", undefined);
    expect(client.downloadArtifact).toHaveBeenNthCalledWith(2, "cap_1", "pdf");
    expect(readFileSync(files[2], "utf8")).toBe("# Hi");
    expect(JSON.parse(readFileSync(files[3], "utf8"))).toEqual({ title: "Hi" });
  });
});

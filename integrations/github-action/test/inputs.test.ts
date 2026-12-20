import { describe, expect, it } from "vitest";
import { parseBool, parseCaptureOptions, parseFormats, parseList, parseMinScore } from "../src/inputs.js";
import { config } from "./helpers.js";

describe("parseList", () => {
  it("splits on newlines and commas, trims and removes duplicates", () => {
    expect(parseList(" https://a.dev ,\nhttps://b.dev\n\nhttps://a.dev,")).toEqual(["https://a.dev", "https://b.dev"]);
    expect(parseList("")).toEqual([]);
  });
});

describe("parseBool", () => {
  it("reads true/false and uses the fallback for empty input", () => {
    expect(parseBool("x", "TRUE", false)).toBe(true);
    expect(parseBool("x", "false", true)).toBe(false);
    expect(parseBool("x", "", true)).toBe(true);
    expect(() => parseBool("full-page", "yes", true)).toThrow(/"full-page" must be true or false/);
  });
});

describe("parseInputs", () => {
  it("applies the defaults", () => {
    const cfg = config({ urls: "https://example.com" });
    expect(cfg).toMatchObject({
      mode: "capture",
      baseUrl: "https://pixelhook.dev",
      urls: ["https://example.com/"],
      formats: ["png"],
      deviceProfiles: ["desktop"],
      fullPage: true,
      outputDir: "pixelhook-captures",
      uploadArtifact: true,
      artifactName: "pixelhook-captures",
      failOnError: true,
      timeoutMs: 300_000,
      commentOnPr: false,
      captureOptions: {},
    });
  });

  it("requires the api key", () => {
    expect(() => config({ "api-key": "", urls: "https://a.dev" })).toThrow(/"api-key" is required/);
  });

  it("parses several urls and devices", () => {
    const cfg = config({ urls: "https://a.dev/x\nhttps://b.dev", "device-profiles": "desktop, iphone_15_pro" });
    expect(cfg.urls).toEqual(["https://a.dev/x", "https://b.dev/"]);
    expect(cfg.deviceProfiles).toEqual(["desktop", "iphone_15_pro"]);
  });

  it("rejects non-http urls, credentials and unknown devices", () => {
    expect(() => config({ urls: "ftp://a.dev" })).toThrow(/must use http or https/);
    expect(() => config({ urls: "not a url" })).toThrow(/invalid URL/);
    expect(() => config({ urls: "https://u:p@a.dev" })).toThrow(/must not contain credentials/);
    expect(() => config({ urls: "https://a.dev", "device-profiles": "iphone_6" })).toThrow(
      /"device-profiles" has an unknown value "iphone_6"/,
    );
  });

  it("requires urls in capture mode unless a deployment url is given", () => {
    expect(() => config({})).toThrow(/"urls" is required/);
    expect(config({}, "https://preview.example.com").urls).toEqual(["https://preview.example.com/"]);
    expect(config({ urls: "https://a.dev" }, "https://preview.example.com").urls).toEqual(["https://a.dev/"]);
  });

  it("validates mode-specific inputs", () => {
    expect(() => config({ mode: "nope" })).toThrow(/"mode" has an unknown value/);
    expect(() => config({ mode: "flow" })).toThrow(/"flow-id" is required/);
    expect(config({ mode: "flow", "flow-id": "flow_1" }).flowId).toBe("flow_1");
    expect(() => config({ mode: "audit" })).toThrow(/"url" is required in audit mode/);
    expect(config({ mode: "audit", url: "https://a.dev", "min-score": "80" }).minScore).toEqual({ all: 80 });
    expect(config({ mode: "compare", url: "https://a.dev" }).profiles).toEqual(["desktop", "iphone_15_pro"]);
    expect(() => config({ mode: "compare", url: "https://a.dev", profiles: "desktop" })).toThrow(/2 to 4/);
    expect(config({ mode: "audit" }, "https://preview.example.com").url).toBe("https://preview.example.com/");
  });

  it("validates timeout-seconds, base-url and comment-on-pr", () => {
    expect(config({ urls: "https://a.dev", "timeout-seconds": "60" }).timeoutMs).toBe(60_000);
    expect(() => config({ urls: "https://a.dev", "timeout-seconds": "0" })).toThrow(/positive whole number/);
    expect(() => config({ urls: "https://a.dev", "base-url": "file:///x" })).toThrow(/"base-url"/);
    expect(() => config({ urls: "https://a.dev", "comment-on-pr": "true" })).toThrow(/needs "github-token"/);
  });
});

describe("parseFormats", () => {
  it("accepts known formats and at most one image format", () => {
    expect(parseFormats("")).toEqual(["png"]);
    expect(parseFormats("webp, pdf, markdown, metadata")).toEqual(["webp", "pdf", "markdown", "metadata"]);
    expect(() => parseFormats("png,jpeg")).toThrow(/only one image format, got: png, jpeg/);
    expect(() => parseFormats("png,bmp")).toThrow(/"formats" has an unknown value "bmp"/);
  });
});

describe("parseCaptureOptions", () => {
  it("parses a JSON object", () => {
    expect(parseCaptureOptions('{"waitMs": 500, "blockAdsAndBanners": true}')).toEqual({ waitMs: 500, blockAdsAndBanners: true });
    expect(parseCaptureOptions("  ")).toEqual({});
  });
  it("rejects invalid JSON, non-objects and options the action sets itself", () => {
    expect(() => parseCaptureOptions("{nope")).toThrow(/not valid JSON/);
    expect(() => parseCaptureOptions("[1]")).toThrow(/must be a JSON object/);
    expect(() => parseCaptureOptions('{"url": "https://x.dev"}')).toThrow(/must not set url/);
  });
});

describe("parseMinScore", () => {
  it("reads one number or category=number pairs", () => {
    expect(parseMinScore("")).toBeUndefined();
    expect(parseMinScore("75")).toEqual({ all: 75 });
    expect(parseMinScore("overall=80, accessibility=90")).toEqual({ categories: { overall: 80, accessibility: 90 } });
  });
  it("rejects bad values", () => {
    expect(() => parseMinScore("101")).toThrow(/0 to 100/);
    expect(() => parseMinScore("speed=50")).toThrow(/unknown value "speed"/);
    expect(() => parseMinScore("seo")).toThrow(/0 to 100/);
    expect(() => parseMinScore("seo=1=2")).toThrow(/category=number/);
  });
});

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ArtifactKind, CaptureFormat, CaptureRecord } from "@pixelhook/sdk";
import type { Client } from "./types.js";

type Output =
  | { type: "binary"; kind?: ArtifactKind; ext: string }
  | { type: "text"; key: string; ext: string; json?: boolean };

/** Where each capture format comes from and the file extension it is saved with. */
export const OUTPUTS: Record<CaptureFormat, Output> = {
  png: { type: "binary", ext: "png" },
  jpeg: { type: "binary", ext: "jpg" },
  avif: { type: "binary", ext: "avif" },
  webp: { type: "binary", ext: "webp" },
  tiff: { type: "binary", ext: "tiff" },
  gif: { type: "binary", ext: "gif" },
  pdf: { type: "binary", kind: "pdf", ext: "pdf" },
  video: { type: "binary", kind: "video", ext: "mp4" },
  html: { type: "binary", kind: "html", ext: "html" },
  mhtml: { type: "binary", kind: "mhtml", ext: "mhtml" },
  markdown: { type: "text", key: "markdown", ext: "md" },
  text: { type: "text", key: "text", ext: "txt" },
  metadata: { type: "text", key: "metadata", ext: "metadata.json", json: true },
  elements: { type: "text", key: "elements", ext: "elements.json", json: true },
  json: { type: "text", key: "json", ext: "data.json", json: true },
  audit: { type: "text", key: "audit", ext: "audit.json", json: true },
};

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9._]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .slice(0, 80)
    .replace(/[-._]+$/, "");

/** `<host>-<path-slug>-<suffix>`, e.g. `example.com-pricing-desktop`. The root path is `home`. */
export function baseName(url: string, suffix: string): string {
  const u = new URL(url);
  const host = slug(u.host.replace(":", "-")) || "page";
  const page = slug(`${u.pathname}${u.search}`) || "home";
  return [host, page, slug(suffix)].filter(Boolean).join("-");
}

/** Adds -2, -3, ... when a name was already used in this run. */
export function uniqueName(base: string, used: Set<string>): string {
  let name = base;
  for (let i = 2; used.has(name); i++) name = `${base}-${i}`;
  used.add(name);
  return name;
}

/** Writes one file per requested format and returns their paths (output-dir/<name>). */
export async function saveCaptureFiles(
  client: Client,
  record: CaptureRecord,
  formats: readonly CaptureFormat[],
  outputDir: string,
  base: string,
): Promise<string[]> {
  await mkdir(outputDir, { recursive: true });
  const files: string[] = [];
  for (const format of formats) {
    const out = OUTPUTS[format];
    if (!out) continue;
    let data: Uint8Array | string;
    if (out.type === "binary") {
      data = await client.downloadArtifact(record.id, out.kind);
    } else {
      const value = record.extractedJson?.[out.key];
      if (value === undefined || value === null) continue;
      data = out.json || typeof value !== "string" ? `${JSON.stringify(value, null, 2)}\n` : value;
    }
    const file = path.join(outputDir, `${base}.${out.ext}`);
    await writeFile(file, data);
    files.push(file);
  }
  return files;
}

export async function writeJson(outputDir: string, name: string, value: unknown): Promise<string> {
  await mkdir(outputDir, { recursive: true });
  const file = path.join(outputDir, name);
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
}

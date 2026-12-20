// Rebuilds the bundle into a temporary file and fails if dist/index.js differs from it.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { bundle } from "./build.mjs";

const dir = mkdtempSync(path.join(tmpdir(), "pixelhook-dist-"));
try {
  const fresh = path.join(dir, "index.js");
  await bundle(fresh);
  let committed = "";
  try {
    committed = readFileSync("dist/index.js", "utf8");
  } catch {}
  if (committed !== readFileSync(fresh, "utf8")) {
    console.error("dist/index.js is out of date. Run `npm run build` and commit dist/.");
    process.exit(1);
  }
  console.log("dist/index.js is up to date.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

import { execFileSync } from "node:child_process";
import { copyFileSync, rmSync } from "node:fs";
import { build } from "esbuild";

rmSync("dist", { recursive: true, force: true });

const sharedOptions = {
  entryPoints: ["src/index.ts"],
  bundle: true,
  platform: "neutral",
  target: "es2022",
  sourcemap: true,
};

await Promise.all([
  build({
    ...sharedOptions,
    format: "esm",
    outfile: "dist/index.mjs",
  }),
  build({
    ...sharedOptions,
    format: "cjs",
    outfile: "dist/index.cjs",
  }),
]);

execFileSync("npx", ["tsc", "--emitDeclarationOnly"], { stdio: "inherit" });
copyFileSync("dist/index.d.ts", "dist/index.d.cts");

console.log("Built dist/index.mjs, dist/index.cjs, dist/index.d.ts, dist/index.d.cts");

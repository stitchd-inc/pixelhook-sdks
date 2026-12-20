// Bundles src/main.ts into one ESM file. `node scripts/build.mjs [outfile]` (default dist/index.js).
import { build } from "esbuild";

export async function bundle(outfile = "dist/index.js") {
  await build({
    entryPoints: ["src/main.ts"],
    outfile,
    bundle: true,
    platform: "node",
    target: "node20",
    format: "esm",
    legalComments: "none",
    logLevel: "warning",
    // Bundled CommonJS dependencies call require() for Node built-ins.
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  });
}

if (import.meta.url === `file://${process.argv[1]}`) await bundle(process.argv[2]);

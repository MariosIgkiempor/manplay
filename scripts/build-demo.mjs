// Builds the app on the harness's fake backend as a static site, for the live demo on the
// website (docs/harness.md). The demo is served under /demo/, so the build uses that base.
//
//   node scripts/build-demo.mjs [out-dir]   # default: ../manplay-web/public/demo
//
// The out-dir is replaced as a whole, so files from an older build do not linger.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BASE_PATH = "/demo/";
const BUILT_SITE = join(ROOT, "dist", "client");
const outDir = resolve(process.argv[2] ?? join(ROOT, "..", "manplay-web", "public", "demo"));

const log = (message) => process.stdout.write(`build-demo: ${message}\n`);

log(`building with base ${BASE_PATH}`);
execFileSync("pnpm", ["exec", "vite", "build", "--mode", "demo", "--base", BASE_PATH], {
	cwd: ROOT,
	stdio: "inherit",
});

if (!existsSync(join(BUILT_SITE, "index.html"))) {
	throw new Error(`the build left no ${join(BUILT_SITE, "index.html")}`);
}

rmSync(outDir, { recursive: true, force: true });
cpSync(BUILT_SITE, outDir, { recursive: true });
log(`copied to ${outDir}`);

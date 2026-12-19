#!/usr/bin/env node
// Puts dubpl8's iPhone icons into the Xcode project that `tauri ios init` generates.
//
//   node scripts/ios-icons.mjs
//
// `tauri ios init` fills the project's AppIcon set with Tauri's own icon, so without this step
// the app on the phone and in TestFlight shows the Tauri logo. The icons come from
// src-tauri/icons/ios (made by `pnpm tauri icon assets/icon-ios.svg --ios-color "#F2EEE6"`).
// The script stops with an error when the set names a file the icons folder lacks, so a
// mismatch fails the build instead of shipping the default icon.

import { copyFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const fail = (message) => {
	process.stderr.write(`ios-icons: ${message}\n`);
	process.exit(1);
};

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "src-tauri/icons/ios");
const appleDir = join(root, "src-tauri/gen/apple");

function findIconSet(dir) {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (!entry.isDirectory() || entry.name === "build") continue;
		const path = join(dir, entry.name);
		if (entry.name === "AppIcon.appiconset") return path;
		const found = findIconSet(path);
		if (found) return found;
	}
	return null;
}

if (!existsSync(appleDir)) {
	fail("src-tauri/gen/apple is missing; run `pnpm tauri ios init` first");
}
const target = findIconSet(appleDir);
if (!target) {
	fail("no AppIcon.appiconset under src-tauri/gen/apple");
}

const contents = JSON.parse(readFileSync(join(target, "Contents.json"), "utf8"));
const wanted = contents.images.map((image) => image.filename).filter(Boolean);
const have = new Set(readdirSync(source));
const missing = wanted.filter((name) => !have.has(name));
if (missing.length > 0) {
	fail(`src-tauri/icons/ios lacks ${missing.join(", ")}`);
}
for (const name of wanted) copyFileSync(join(source, name), join(target, name));
process.stdout.write(`ios-icons: copied ${wanted.length} icons into ${target}\n`);

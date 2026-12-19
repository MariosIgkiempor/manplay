// Builds manplay for the iOS Simulator, installs it and opens it.
//
//   pnpm ios:sim                       # build, install, open on the booted simulator
//   pnpm ios:sim --no-build            # install and open the last build again
//   pnpm ios:sim --device "iPhone 18 Pro"   # a simulator by name or UDID (booted if needed)
//
// The app is opened with MANPLAY_DAV_BASE (default http://127.0.0.1:8099, the made-up library
// served on this Mac), which overrides the address built into webdav.rs. The simulator shares
// this Mac's network, so a build whose built-in address is the real Taildrive is refused: opening
// it from the home screen would reach the real library.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const REAL_LIBRARY_ADDRESS = "100.100.100.100:8080";
const BUNDLE_ID = "app.dubpl8";
const repoRoot = resolve(import.meta.dirname, "..");
const appPath = join(repoRoot, "src-tauri/gen/apple/build/arm64-sim/manplay.app");
const davBase = process.env.MANPLAY_DAV_BASE ?? "http://127.0.0.1:8099";

const log = (message) => process.stdout.write(`ios-simulator: ${message}\n`);
const fail = (message) => {
	process.stderr.write(`ios-simulator: ${message}\n`);
	process.exit(1);
};

function parseArguments(argv) {
	const options = { build: true, device: undefined };
	for (let index = 0; index < argv.length; index += 1) {
		const argument = argv[index];
		if (argument === "--no-build") options.build = false;
		else if (argument === "--device") options.device = argv[++index];
		else fail(`unknown option ${argument}`);
	}
	return options;
}

function run(command, args, extraEnvironment = {}) {
	const result = spawnSync(command, args, {
		cwd: repoRoot,
		stdio: "inherit",
		env: { ...process.env, ...extraEnvironment },
	});
	if (result.status !== 0) fail(`${command} ${args.join(" ")} failed (exit ${result.status})`);
}

function simulators() {
	const listing = JSON.parse(
		execFileSync("xcrun", ["simctl", "list", "devices", "available", "--json"], {
			encoding: "utf8",
		}),
	);
	return Object.values(listing.devices).flat();
}

function pickSimulator(wanted) {
	const all = simulators();
	if (wanted === undefined) {
		const booted = all.find((device) => device.state === "Booted");
		if (booted === undefined) fail("no simulator is booted: boot one or pass --device <name>");
		return booted;
	}
	const matches = all.filter((device) => device.udid === wanted || device.name === wanted);
	const booted = matches.find((device) => device.state === "Booted");
	if (booted !== undefined) return booted;
	if (matches.length === 0) fail(`no simulator called ${wanted}`);
	if (matches.length > 1) fail(`several simulators are called ${wanted}: pass a UDID`);
	log(`booting ${matches[0].name}`);
	run("xcrun", ["simctl", "boot", matches[0].udid]);
	return matches[0];
}

async function warnIfLibraryUnreachable() {
	try {
		await fetch(davBase, {
			method: "PROPFIND",
			headers: { Depth: "0" },
			signal: AbortSignal.timeout(2000),
		});
	} catch {
		log(`nothing answers at ${davBase}: start the made-up library first, or joining will fail`);
	}
}

const options = parseArguments(process.argv.slice(2));
const simulator = pickSimulator(options.device);
await warnIfLibraryUnreachable();

if (options.build) {
	log("building (the first build takes several minutes)");
	run("node", [join(repoRoot, "scripts/ios-icons.mjs")]);
	run("pnpm", ["tauri", "ios", "build", "--target", "aarch64-sim", "--ci"]);
}
if (!existsSync(appPath)) fail(`no build at ${appPath}: run without --no-build`);
if (readFileSync(join(appPath, "manplay")).includes(REAL_LIBRARY_ADDRESS)) {
	fail(
		`this build's built-in address is the real library (${REAL_LIBRARY_ADDRESS}): point DEFAULT_BASE in src-tauri/src/webdav.rs at the made-up one and build again`,
	);
}

log(`installing on ${simulator.name}`);
run("xcrun", ["simctl", "install", simulator.udid, appPath]);
log(`opening with the library at ${davBase}`);
run("xcrun", ["simctl", "launch", "--terminate-running-process", simulator.udid, BUNDLE_ID], {
	SIMCTL_CHILD_MANPLAY_DAV_BASE: davBase,
});

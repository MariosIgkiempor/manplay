// Runs manplay's frontend in a headless browser against a fake backend, and drives it from the
// command line: open a page, click, type, read the page as text, take a screenshot. For agents
// that need to see the app without the desktop. See docs/harness.md.
//
// `start` leaves one background process holding the dev server, the browser and the open page;
// every other command is a request to it, so the page keeps its state between commands.

import { spawn } from "node:child_process";
import { mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { json as readJson } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ALLOWED_SMALL_TARGETS, FINGER, findSmallTargets } from "./finger-targets.mjs";
import { PHONE_TOUR } from "./phone-tour.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORK_DIR = join(ROOT, "node_modules", ".cache", "manplay-harness");
const STATE_FILE = join(WORK_DIR, "state.json");
const LOG_FILE = join(WORK_DIR, "daemon.log");
const SHOTS_DIR = join(WORK_DIR, "shots");
const SETTLE_MS = 2000;
const ACTION_TIMEOUT_MS = 8000;
/** Longer than a finger has to rest on something for its menu. */
const HOLD_MS = 700;
/** The first page is built from cold, which in a fresh checkout takes longer than any later step. */
const FIRST_LOAD_TIMEOUT_MS = 60_000;
const WINDOWS_USER_AGENT =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0";
const LINUX_USER_AGENT =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/60.5 Safari/605.1.15";

const IPHONE_USER_AGENT =
	"Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
/** The size of the page on an iPhone, in CSS pixels. */
const IPHONE_VIEWPORT = { width: 390, height: 844 };
const PLATFORMS = ["mac", "windows", "linux", "iphone"];

/** One page of each kind, for `tour`. Ids are those of the fake backend's `full` scenario. */
const TOUR = [
	["library", "/"],
	["files", "/files"],
	["metadata", "/metadata"],
	["playlist", "/playlists/1"],
	["smart-playlist", "/smart/2"],
	["computed-playlist", "/smart/computed/folder-1.tag-4~.tag-5"],
	["tag", "/tags/Genre/House"],
	["import", "/import"],
	["import-downloads", "/import/1"],
	["import-itunes", "/import/2"],
	["remote", "/remote"],
	["remote-review", "/remote?review=both"],
	["remote-members", "/remote?tab=members"],
	["remote-settings", "/remote?tab=settings"],
	["backups", "/backups"],
	["backup", "/backups/2"],
	["backup-add", "/backups/add"],
	["usb", "/usb?mount=%2FVolumes%2FDJ%20STICK"],
	["usb-export", "/usb?mount=%2FVolumes%2FDJ%20STICK&tab=export"],
	["rekordbox", "/rekordbox"],
	["deleted", "/deleted"],
	["history", "/history"],
	["history-changes", "/history?view=changes"],
	["history-files", "/history?view=files"],
	["getting-started", "/getting-started"],
	["perform", "/perform"],
	["settings", "/settings"],
];

const USAGE = `manplay harness: the app in a headless browser, on a fake backend.

  bun run harness start [--platform mac|windows|linux|iphone] [--width 1280] [--height 820] [--scale 1] [--motion]
  bun run harness stop | status

  bun run harness goto <path>                 open a route, e.g. /settings
  bun run harness text [selector]             the page (or one part) as an accessibility tree
  bun run harness shot [name] [--selector s] [--full]   save a PNG, print its path
  bun run harness click <selector> [--right] [--double]
  bun run harness tap <selector>              a finger's press, on the phone
  bun run harness hover <selector>
  bun run harness fill <selector> <text>
  bun run harness press <key>                 e.g. Escape, Meta+k, ArrowDown
  bun run harness type <text>
  bun run harness scroll <selector> <pixels>  scrolls it, or the scrolling area it is in
  bun run harness swipe <selector | x,y> <dx> <dy> [--steps 8] [--ms 240]
                                              a finger dragged from the middle of it, or a point
  bun run harness drag <selector | x,y> <selector | x,y> [--hold]
                                              the mouse pressed on one and let go on the other; --hold
                                              keeps it pressed there (see the dragged thing), drop lets go
  bun run harness drop
  bun run harness tour [folder]               a screenshot of every kind of page; on the phone also with its
                                              sheets open, failing when something is too small for a finger
  bun run harness targets                     what on the page as it stands is too small for a finger
  bun run harness walk-tutorial [chapter] [--shots]
                                              does the tutorial's steps with a pointer and keys: every
                                              chapter in a row and then each on its own, or one on its
                                              own; fails at the first step that stalls. --shots saves
                                              each step in shots/tutorial/
  bun run harness wait <selector | milliseconds>
  bun run harness eval <javascript>           runs in the page, prints the result as JSON
  bun run harness errors                      console errors and commands the fake backend lacks
  bun run harness resize <width> <height>
  bun run harness scenario <full|empty|large|restored|usb-first|usb-changes|usb-tight|usb-gemini|perform-set> restart the app from another set of data
  bun run harness emit <event> <json>         send a backend event, e.g. sync-progress
  bun run harness ddj <json>                  the made-up DDJ-400: a control, e.g. {"kind":"play","deck":"one"},
                                              or its browse knob and LOAD, e.g. {"kind":"turn","steps":3,"fast":false}

Selectors are Playwright's: text=Settings, role=button[name="Sync"], or CSS.
`;

function readState() {
	try {
		return JSON.parse(readFileSync(STATE_FILE, "utf8"));
	} catch {
		return null;
	}
}

function isAlive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

function runningState() {
	const state = readState();
	return state && isAlive(state.pid) ? state : null;
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// ---- the background process ------------------------------------------------

/** A console message as the browser's console shows it: the values put into its `%s` places. */
async function consoleText(message) {
	const values = await Promise.all(
		message.args().map((arg) => arg.jsonValue().catch(() => String(arg))),
	);
	const [format, ...rest] = values;
	// Only a printf-style message needs putting together; the browser's own text does for the rest.
	if (typeof format !== "string" || !format.includes("%")) {
		const text = message.text();
		// "Failed to load resource" never says which.
		return text.startsWith("Failed to load") ? `${text}: ${message.location().url}` : text;
	}
	const shown = rest.map((value) => (typeof value === "string" ? value : JSON.stringify(value)));
	const filled = format.replaceAll(/%[sdoO]/g, () => shown.shift() ?? "");
	return [filled, ...shown].join(" ");
}

/** Console errors and uncaught errors seen since they were last reported. */
function collectProblems(page) {
	const problems = [];
	page.on("console", (message) => {
		// The fake backend's own way of saying a song has no cover (`install.ts`).
		const noCover = message.location().url.startsWith("harness-no-art:");
		if (message.type() === "error" && !noCover) {
			void consoleText(message).then((text) => problems.push(`console: ${text}`));
		}
	});
	page.on("pageerror", (error) => problems.push(`uncaught: ${error.message}`));
	return {
		take: async () => {
			const unhandled = await page
				.evaluate(() => globalThis.__harness?.unhandled.splice(0) ?? [])
				.catch(() => []);
			const fresh = [...problems.splice(0), ...unhandled.map((c) => `no fake for command: ${c}`)];
			return [...new Set(fresh)];
		},
	};
}

async function settle(page) {
	await page.waitForLoadState("networkidle", { timeout: SETTLE_MS }).catch(() => undefined);
	await page.evaluate(() => document.fonts.ready).catch(() => undefined);
}

/** The app has drawn something to press: a page compiled for the first time takes a while. */
const drawn = (page) =>
	page.locator(":is(a[href], button):visible").first().waitFor({ timeout: FIRST_LOAD_TIMEOUT_MS });

function shotPath(name) {
	if (name && (isAbsolute(name) || name.includes("/"))) {
		return resolve(name);
	}
	const file = name ? name.replace(/\.png$/, "") : `shot-${Date.now()}`;
	return join(SHOTS_DIR, `${file}.png`);
}

/** Scrolls the element, or the closest thing around it that scrolls. Runs in the page. */
function scrollNearest(node, top) {
	let scroller = node;
	while (scroller.parentElement && scroller.scrollHeight <= scroller.clientHeight) {
		scroller = scroller.parentElement;
	}
	scroller.scrollBy({ top });
}

/**
 * Says so when the page is wider than the window, which a phone must never have. Strips that are
 * meant to scroll sideways (chips, pads) are short, so only tall scrollers count.
 */
async function sidewaysNote(page) {
	const over = await page.evaluate(
		() =>
			[...document.querySelectorAll("*")].some(
				(node) =>
					node.scrollWidth > node.clientWidth + 1 &&
					node.clientHeight > 200 &&
					["auto", "scroll"].includes(getComputedStyle(node).overflowX),
			) || document.documentElement.scrollWidth > window.innerWidth,
	);
	return over ? "  (scrolls sideways)" : "";
}

/**
 * One finger landing at x,y, moving by dx,dy in `steps` even moves over `ms`, and lifting. Runs in
 * the page, as touch events sent to what is under the finger: the browser has no way to send a
 * touch that moves. Says whether the page took the moves for itself (`preventDefault`).
 */
async function fingerDrag({ x, y, dx, dy, steps, ms }) {
	const target = document.elementFromPoint(x, y);
	if (!target) {
		throw new Error(`nothing at ${x},${y}`);
	}
	// WebKit makes touches only through its old calls; Chromium only through the constructor.
	const touchAt = (cx, cy) =>
		typeof document.createTouch === "function"
			? document.createTouch(window, target, 1, cx + scrollX, cy + scrollY, cx, cy)
			: new Touch({ identifier: 1, target, clientX: cx, clientY: cy, pageX: cx, pageY: cy });
	const list = (...touches) =>
		typeof document.createTouchList === "function" ? document.createTouchList(...touches) : touches;
	const dispatch = (type, at, down) => {
		const event = new TouchEvent(type, {
			bubbles: true,
			cancelable: true,
			composed: true,
			touches: down ? list(at) : list(),
			targetTouches: down ? list(at) : list(),
			changedTouches: list(at),
		});
		target.dispatchEvent(event);
		return event.defaultPrevented;
	};
	let claimed = false;
	let finger = touchAt(x, y);
	dispatch("touchstart", finger, true);
	for (let i = 1; i <= steps; i += 1) {
		await new Promise((done) => setTimeout(done, ms / steps));
		finger = touchAt(x + (dx * i) / steps, y + (dy * i) / steps);
		claimed = dispatch("touchmove", finger, true) || claimed;
	}
	dispatch("touchend", finger, false);
	return claimed;
}

/**
 * One finger resting at x,y for `ms`, and lifting: what an iPhone tells the page of a hold. Runs in
 * the page.
 */
async function fingerHold({ x, y, ms }) {
	const target = document.elementFromPoint(x, y);
	if (!target) {
		throw new Error(`nothing at ${x},${y}`);
	}
	const finger = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y };
	const dispatch = (type, buttons) =>
		target.dispatchEvent(
			new PointerEvent(type, {
				...finger,
				pointerId: 2,
				pointerType: "touch",
				isPrimary: true,
				buttons,
			}),
		);
	dispatch("pointerdown", 1);
	await new Promise((done) => setTimeout(done, ms));
	dispatch("pointerup", 0);
}

/** Where a swipe starts: the point `x,y`, or the middle of what the selector finds. */
async function startPoint(find, from) {
	const point = /^(-?[\d.]+),(-?[\d.]+)$/.exec(from);
	if (point) {
		return { x: Number(point[1]), y: Number(point[2]) };
	}
	const box = await find(from).boundingBox();
	if (!box) {
		throw new Error(`${from} is not on screen`);
	}
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The tutorial's walk and the script it walks, read afresh so both are as they are on disk now. */
async function loadWalk() {
	const { runnerImport } = await import("vite");
	const { module } = await runnerImport("/src/harness/tutorial-walk.ts", {
		root: ROOT,
		configFile: false,
		logLevel: "error",
		resolve: { tsconfigPaths: true },
	});
	const gaps = ["computer", "phone"].flatMap((device) => module.walkGaps(device));
	if (gaps.length > 0) {
		throw new Error(gaps.join("\n"));
	}
	return module;
}

/**
 * Walks `chapter` of the platform's tutorial on its own; without one, every chapter in a row and
 * then each on its own.
 */
async function walkTutorial(page, baseUrl, platform, chapter, shots) {
	const walk = await loadWalk();
	const device = platform === "iphone" ? "phone" : "computer";
	const onStep = async (step, part) => {
		if (shots) {
			const path = join(SHOTS_DIR, "tutorial", device, part, `${step.id}.png`);
			mkdirSync(dirname(path), { recursive: true });
			await page.screenshot({ path, animations: "disabled" });
		}
	};
	const hold = async (control) => {
		const { x, y, width, height } = await control.boundingBox();
		const middle = { x: x + width / 2, y: y + height / 2 };
		await page.evaluate(fingerHold, { ...middle, ms: HOLD_MS });
	};
	const driver = { page, baseUrl, hold, onStep };
	return chapter === undefined
		? await walk.walkEverything(device, driver)
		: await walk.walkAlone(device, chapter, driver);
}

function actions(page, baseUrl, platform) {
	const phone = platform === "iphone";
	const find = (selector) => page.locator(selector).first();
	const open = (path) => page.goto(new URL(path, baseUrl).href, { waitUntil: "load" });
	const swipe = async (from, dx, dy, { steps = 8, ms = 240 } = {}) => {
		const { x, y } = await startPoint(find, from);
		const claimed = await page.evaluate(fingerDrag, {
			x,
			y,
			dx,
			dy,
			steps: Number(steps),
			ms: Number(ms),
		});
		return `swiped from ${Math.round(x)},${Math.round(y)} by ${dx},${dy}${claimed ? " (the page took it)" : ""}`;
	};
	const setScenario = async (name) => {
		// The page starts again, sometimes before it has answered.
		const loaded = page.waitForEvent("load");
		await page
			.evaluate((next) => globalThis.__harness.setScenario(next), name)
			.catch(() => undefined);
		await loaded;
	};
	/** Takes one `PhoneStep`. */
	const take = (step) => {
		if (typeof step === "string") {
			return find(step).tap();
		}
		if ("hold" in step) {
			// A held finger is a right-click to the page.
			return find(step.hold).click({ button: "right" });
		}
		if ("key" in step) {
			return page.keyboard.press(step.key);
		}
		if ("fill" in step) {
			return find(step.fill).fill(step.text);
		}
		return "swipe" in step ? swipe(step.swipe, step.dx, 0) : setScenario(step.scenario);
	};
	const smallTargets = async () => {
		const found = await page.evaluate(findSmallTargets, {
			finger: FINGER,
			allowed: ALLOWED_SMALL_TARGETS.map(({ target }) => target),
		});
		return found.map(
			({ what, wrong, count }) => `${what} ${wrong}${count > 1 ? ` (${count} like it)` : ""}`,
		);
	};
	/**
	 * The next page opens as the app first does, with no song in the player lying over it and every
	 * tree folded.
	 */
	const forgetSteps = () =>
		page.evaluate(() => {
			sessionStorage.clear();
			localStorage.removeItem("manplay.player.queue");
			localStorage.removeItem("manplay.sidebar.openSmartFolders");
			localStorage.removeItem("manplay.sidebar.openTags");
		});
	/** Opens a page and takes the steps from it; what could not be taken comes back as problems. */
	const visit = async (path, steps) => {
		await open(path);
		await drawn(page);
		await settle(page);
		const problems = [];
		for (const step of steps) {
			try {
				await take(step);
				await settle(page);
			} catch (error) {
				problems.push(`could not take ${JSON.stringify(step)}: ${error.message.split("\n")[0]}`);
			}
		}
		return problems;
	};
	/** A screenshot of one stop of the tour, and on the phone what a finger could not do there. */
	const tourStop = async (folder, [name, path, ...steps]) => {
		const problems = await visit(path, steps);
		const file = join(SHOTS_DIR, folder, `${name}.png`);
		mkdirSync(dirname(file), { recursive: true });
		await page.screenshot({ path: file, animations: "disabled" });
		const sideways = phone ? await sidewaysNote(page) : "";
		problems.push(...(phone ? await smallTargets() : []));
		if (steps.length > 0) {
			await forgetSteps();
		}
		return { line: `${name}  ${path}  ->  ${file}${sideways}`, problems };
	};
	return {
		goto: async ([path = "/"]) => {
			await open(path);
			return `at ${new URL(page.url()).pathname}`;
		},
		text: ([selector = "body"]) => find(selector).ariaSnapshot(),
		shot: async ([name], flags) => {
			const path = shotPath(name);
			mkdirSync(dirname(path), { recursive: true });
			const options = { path, animations: "disabled" };
			await (flags.selector
				? find(flags.selector).screenshot(options)
				: page.screenshot({ ...options, fullPage: flags.full === true }));
			return path;
		},
		click: async ([selector], flags) => {
			await find(selector).click({
				button: flags.right ? "right" : "left",
				clickCount: flags.double ? 2 : 1,
			});
			return `clicked ${selector}`;
		},
		tap: async ([selector]) => {
			await find(selector).tap();
			return `tapped ${selector}`;
		},
		hover: async ([selector]) => {
			await find(selector).hover();
			return `hovering ${selector}`;
		},
		fill: async ([selector, value = ""]) => {
			await find(selector).fill(value);
			return `filled ${selector}`;
		},
		press: async ([key]) => {
			await page.keyboard.press(key);
			return `pressed ${key}`;
		},
		type: async ([value]) => {
			await page.keyboard.type(value);
			return `typed ${value}`;
		},
		scroll: async ([selector, pixels = "400"]) => {
			await find(selector).evaluate(scrollNearest, Number(pixels));
			return `scrolled ${selector}`;
		},
		swipe: ([from = "", dx = "0", dy = "0"], flags) => swipe(from, Number(dx), Number(dy), flags),
		drag: async ([from = "", to = ""], flags) => {
			const pressed = await startPoint(find, from);
			const letGo = await startPoint(find, to);
			await page.mouse.move(pressed.x, pressed.y);
			await page.mouse.down();
			await page.mouse.move(letGo.x, letGo.y, { steps: 8 });
			if (flags.hold !== true) {
				await page.mouse.up();
			}
			return `dragged ${from} to ${to}${flags.hold === true ? ", still held" : ""}`;
		},
		drop: async () => {
			await page.mouse.up();
			return "dropped";
		},
		tour: async ([folder = "tour"]) => {
			const lines = [];
			let wrong = 0;
			for (const stop of phone ? [...TOUR, ...PHONE_TOUR] : TOUR) {
				const { line, problems } = await tourStop(folder, stop);
				wrong += problems.length;
				lines.push(line, ...problems.map((problem) => `    ${problem}`));
			}
			if (wrong > 0) {
				lines.push(`${wrong} control(s) or step(s) wrong for a finger, listed under their pages`);
				throw new Error(lines.join("\n"));
			}
			return lines.join("\n");
		},
		targets: async () => {
			const targets = await smallTargets();
			if (targets.length > 0) {
				throw new Error(targets.join("\n"));
			}
			return `everything to press is ${FINGER} px or more`;
		},
		"walk-tutorial": ([chapter], flags) =>
			walkTutorial(page, baseUrl, platform, chapter, flags.shots === true),
		wait: async ([target]) => {
			await (/^\d+$/.test(target) ? sleep(Number(target)) : find(target).waitFor());
			return `waited for ${target}`;
		},
		eval: async ([source]) => JSON.stringify(await page.evaluate(source), null, 2) ?? "undefined",
		errors: () => "",
		resize: async ([width, height]) => {
			await page.setViewportSize({ width: Number(width), height: Number(height) });
			return `viewport ${width}x${height}`;
		},
		scenario: async ([name]) => {
			await setScenario(name);
			return `scenario ${name}`;
		},
		ddj: async ([json]) => {
			await page.evaluate((action) => globalThis.__harness.ddj(action), JSON.parse(json));
			return `ddj ${json}`;
		},
		emit: async ([event, json = "null"]) => {
			await page.evaluate(
				([name, payload]) => globalThis.__harness.emit(name, payload),
				[event, JSON.parse(json)],
			);
			return `emitted ${event}`;
		},
	};
}

function readBody(request) {
	return new Promise((done, fail) => {
		let body = "";
		request.on("data", (chunk) => {
			body += chunk;
		});
		request.on("end", () => done(body));
		request.on("error", fail);
	});
}

async function answer(request, handlers, problems, page) {
	const { command, args, flags } = JSON.parse(await readBody(request));
	const handler = handlers[command];
	if (!handler) {
		return { ok: false, output: `unknown command "${command}"`, problems: [] };
	}
	try {
		const output = await handler(args, flags);
		await settle(page);
		return { ok: true, output, problems: await problems.take() };
	} catch (error) {
		return { ok: false, output: String(error?.message ?? error), problems: await problems.take() };
	}
}

async function runDaemon(options) {
	const { createServer } = await import("vite");
	const { chromium, webkit } = await import("playwright");
	// Another checkout's harness may hold 3210; then the next free port is used.
	const vite = await createServer({
		root: ROOT,
		mode: "harness",
		server: { port: 3210, strictPort: false },
	});
	await vite.listen();
	const baseUrl = vite.resolvedUrls?.local[0] ?? "http://localhost:3210/";

	// The app's webview is WebKit on macOS and Linux (WebKitGTK) and Chromium (WebView2) on Windows.
	if (!PLATFORMS.includes(options.platform)) {
		throw new Error(`unknown platform "${options.platform}": ${PLATFORMS.join(", ")}`);
	}
	const windows = options.platform === "windows";
	const userAgent = {
		windows: WINDOWS_USER_AGENT,
		linux: LINUX_USER_AGENT,
		iphone: IPHONE_USER_AGENT,
	}[options.platform];
	const phone = options.platform === "iphone";
	// Where WebKit cannot be installed, MANPLAY_HARNESS_CHROMIUM names a Chromium to run every platform in.
	const installedChromium = process.env.MANPLAY_HARNESS_CHROMIUM;
	const browser = installedChromium
		? await chromium.launch({ executablePath: installedChromium })
		: await (windows ? chromium : webkit).launch();
	const context = await browser.newContext({
		viewport: { width: options.width, height: options.height },
		deviceScaleFactor: options.scale,
		// Still by default, so screenshots are steady; --motion plays animations to watch them.
		reducedMotion: options.motion ? "no-preference" : "reduce",
		...(userAgent ? { userAgent } : {}),
		...(phone ? { hasTouch: true, isMobile: true } : {}),
	});
	context.setDefaultTimeout(ACTION_TIMEOUT_MS);
	const page = await context.newPage();
	const problems = collectProblems(page);
	await page.goto(baseUrl, { waitUntil: "load", timeout: FIRST_LOAD_TIMEOUT_MS });
	// Left while still loading, the page would report its modules as missing.
	await drawn(page).catch(() => undefined);
	await settle(page);

	const handlers = actions(page, baseUrl, options.platform);
	const stop = async () => {
		rmSync(STATE_FILE, { force: true });
		await browser.close();
		await vite.close();
		process.exit(0);
	};
	const control = createHttpServer((request, response) => {
		const reply = (body) => response.end(JSON.stringify(body));
		if (request.url === "/stop") {
			reply({ ok: true, output: "stopped", problems: [] });
			return void stop();
		}
		return void answer(request, handlers, problems, page).then(reply);
	});
	control.listen(0, "127.0.0.1", () => {
		const state = {
			pid: process.pid,
			controlPort: control.address().port,
			url: baseUrl,
			...options,
		};
		writeFileSync(STATE_FILE, JSON.stringify(state, null, "\t"));
	});
	process.on("SIGTERM", () => void stop());
}

// ---- the command line ------------------------------------------------------

function print(line) {
	process.stdout.write(`${line}\n`);
}

async function start(flags) {
	if (runningState()) {
		print("harness is already running (bun run harness stop to end it)");
		return;
	}
	mkdirSync(WORK_DIR, { recursive: true });
	rmSync(STATE_FILE, { force: true });
	const log = openSync(LOG_FILE, "w");
	const phone = flags.platform === "iphone";
	const options = JSON.stringify({
		platform: flags.platform ?? "mac",
		width: Number(flags.width ?? (phone ? IPHONE_VIEWPORT.width : 1280)),
		height: Number(flags.height ?? (phone ? IPHONE_VIEWPORT.height : 820)),
		scale: Number(flags.scale ?? 1),
		motion: flags.motion === true,
	});
	const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "daemon", options], {
		cwd: ROOT,
		detached: true,
		stdio: ["ignore", log, log],
	});
	child.unref();
	for (let attempt = 0; attempt < 120; attempt += 1) {
		await sleep(500);
		const state = readState();
		if (state) {
			print(`harness running: ${state.url} (${state.platform}, ${state.width}x${state.height})`);
			return;
		}
		if (!isAlive(child.pid)) {
			break;
		}
	}
	print(`harness did not start. The end of ${LOG_FILE}:`);
	print(readFileSync(LOG_FILE, "utf8").trim().split("\n").slice(-12).join("\n"));
	print("If a browser is missing: bunx playwright install webkit chromium");
	process.exitCode = 1;
}

/**
 * The daemon's answer, however long it takes: `fetch` gives up after five minutes, and walking the
 * whole tutorial with `--motion` takes longer.
 */
function post(url, body) {
	return new Promise((resolveAnswer, reject) => {
		httpRequest(url, { method: "POST" }, (response) => {
			readJson(response).then(resolveAnswer, reject);
		})
			.on("error", reject)
			.end(JSON.stringify(body));
	});
}

async function send(command, args, flags) {
	const state = runningState();
	if (!state) {
		print("harness is not running: bun run harness start");
		process.exitCode = 1;
		return;
	}
	const { ok, output, problems } = await post(
		`http://127.0.0.1:${state.controlPort}/${command === "stop" ? "stop" : ""}`,
		{ command, args, flags },
	);
	if (output) {
		print(output);
	}
	if (problems.length > 0) {
		print(`\n${problems.length} problem(s) since the last command:`);
		for (const problem of problems) {
			print(`  ${problem}`);
		}
	}
	if (!ok) {
		process.exitCode = 1;
	}
}

/** A negative number on the command line (a swipe's -120) is a value, not a flag. */
const NEGATIVE = /^-[\d.]/;

function main() {
	const { positionals, values: flags } = parseArgs({
		// Hidden behind a space while flags are read, so it stays among the positionals.
		args: process.argv.slice(2).map((arg) => (NEGATIVE.test(arg) ? ` ${arg}` : arg)),
		allowPositionals: true,
		options: {
			platform: { type: "string" },
			width: { type: "string" },
			height: { type: "string" },
			scale: { type: "string" },
			selector: { type: "string" },
			full: { type: "boolean" },
			hold: { type: "boolean" },
			motion: { type: "boolean" },
			right: { type: "boolean" },
			double: { type: "boolean" },
			steps: { type: "string" },
			ms: { type: "string" },
			shots: { type: "boolean" },
		},
	});
	const [command, ...args] = positionals.map((arg) => arg.trimStart());
	if (command === "daemon") {
		return runDaemon(JSON.parse(args[0]));
	}
	if (command === "start") {
		return start(flags);
	}
	if (command === "status") {
		const state = runningState();
		return print(state ? `running: ${state.url} (${state.platform})` : "not running");
	}
	if (!command || command === "help") {
		return print(USAGE);
	}
	return send(command, args, flags);
}

await main();

// biome-ignore lint/correctness/noUnresolvedImports: playwright exports both; Biome cannot see them.
import type { Locator, Page } from "playwright";
import { type Chapter, type ChapterId, TUTORIAL_PROGRESS_KEY } from "#/lib/tutorial.ts";
import { HOLE_PADDING } from "#/lib/tutorial-geometry.ts";
import { type TourStep, tourSelector } from "#/lib/tutorial-script.ts";
import {
	chapterIn,
	chapterIsBuilt,
	endsChapter,
	TUTORIALS,
	type Tutorial,
	type TutorialDevice,
} from "#/lib/tutorials.ts";

/**
 * Walks a device's tutorial as a person would, with a real pointer and keys on a computer and a
 * finger on an iPhone: at each step it waits for the card beside its lit control, does what the
 * step asks, and sees the card move on. The harness runs it (`bun run harness walk-tutorial`), so a
 * step nobody can finish is found without a hand.
 */

/** Does what a step asks, at its lit control. */
type StepAction = (page: Page, control: Locator, step: TourStep, driver: Driver) => Promise<void>;

/** Where a walk runs: the page, and what of the harness the walk uses on it. */
export interface Driver {
	page: Page;
	baseUrl: string;
	/** Rests a finger on a control until its menu has opened, and lifts it. */
	hold: (control: Locator) => Promise<void>;
	/** Called as each step is shown, before it is done; `walk` names the walk it is on. */
	onStep: (step: TourStep, walk: string) => Promise<void>;
}

/** By the step's id. */
type StepActions = Readonly<Record<string, StepAction>>;

const LIT = "[data-tour-lit]";
const CARD = "[data-tutorial-overlay] [role=dialog]";
const RING = "[data-tour-ring]";
/** How far the ring may be from its place around the control, for edges between pixels. */
const RING_SLACK = 2;
const POLL_MS = 50;
/** Longest a step may take, the made-up work it waits for (a copy, an export) included. */
const STEP_TIMEOUT_MS = 15_000;
/** How far below the first song row a stroke of the brush goes, in rows. */
const PAINTED_ROWS = 3;

/** The least a finger hits reliably, in CSS pixels (Apple's guidelines). */
const FINGER = 44;

const click: StepAction = (_page, control) => control.click();
const rightClick: StepAction = (_page, control) => control.click({ button: "right" });
/** The made-up backend finishes the step's work by itself. */
const wait: StepAction = () => Promise.resolve();

/** Types into the field the step before left focused, as its card says to. */
const name =
	(typed: string): StepAction =>
	async (page) => {
		await page.keyboard.type(typed);
		await page.keyboard.press("Enter");
	};

const press =
	(key: string): StepAction =>
	(page) =>
		page.keyboard.press(key);

const tap: StepAction = (_page, control) => control.tap();

const holdDown: StepAction = (_page, control, _step, { hold }) => hold(control);

/** Types into the lit field, and taps the button beside it that takes the name. */
const nameThenTap =
	(typed: string, button: string): StepAction =>
	async (page, control) => {
		await control.tap();
		await page.keyboard.type(typed);
		await page.getByRole("button", { name: button, exact: true }).tap();
	};

/** Taps a tag in the lit strip that the song does not have. */
const tapTag: StepAction = (_page, control) =>
	control.locator("button[aria-pressed=false]").first().tap();

async function middleOf(control: Locator) {
	const box = await control.boundingBox();
	if (box === null) {
		throw new Error("the control went away before it could be used");
	}
	return {
		x: box.x + box.width / 2,
		y: box.y + box.height / 2,
		right: box.x + box.width,
		height: box.height,
	};
}

/** Carries the lit song to the control lit once the drag has started. */
const dragToLit: StepAction = async (page, control, step) => {
	if (step.whileDragging === undefined) {
		throw new Error("the step names no control to drop on (whileDragging)");
	}
	const from = await middleOf(control);
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(from.x + 20, from.y + 20, { steps: 4 });
	const target = page.locator(`${LIT}${tourSelector(step.whileDragging)}`);
	await target.waitFor();
	const onto = await middleOf(target);
	await page.mouse.move(onto.x, onto.y, { steps: 10 });
	await page.mouse.up();
};

const paintDown: StepAction = async (page, control) => {
	const from = await middleOf(control);
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(from.x, from.y + from.height * PAINTED_ROWS, { steps: 12 });
	await page.mouse.up();
};

/** Drags the fader in the lit row from where it stands past its right end. */
const slideAcross: StepAction = async (page, control) => {
	const from = await middleOf(control.getByRole("slider"));
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(from.right + 10, from.y, { steps: 12 });
	await page.mouse.up();
};

/**
 * What each step asks for. A step that ends on a press of its control needs no line: the press is
 * walked by its gesture. Every step that ends on a state does.
 */
const COMPUTER_ACTIONS: StepActions = {
	"home.confirm": click,
	"import.run": click,
	"cleanUp.accept": click,
	"cleanUp.sure": click,
	"organise.tagName": name("Warm-up"),
	"organise.tagDrag": dragToLit,
	"organise.playlistName": name("First set"),
	"organise.playlistDrag": dragToLit,
	"organise.smartTag": click,
	"group.emoji": click,
	"group.byCreate": click,
	"group.byOpen": click,
	"group.playlist": click,
	"group.template": click,
	"quickTag.paint": paintDown,
	"quickTag.stopPaint": click,
	"quickTag.record": press("1"),
	"quickTag.press": press("1"),
	"analyse.watch": wait,
	"grid.setOne": click,
	"grid.cue": click,
	"perform.mode": click,
	"perform.loadOne": click,
	"perform.playOne": click,
	"perform.loadTwo": click,
	"perform.playTwo": click,
	"perform.sync": click,
	"perform.crossfade": slideAcross,
	"backUp.copied": wait,
	"share.begin": click,
	"share.sure": click,
	"share.deleted": click,
	"share.restore": click,
	"share.history": click,
	"export.run": click,
	"export.eject": click,
};

const PHONE_ACTIONS: StepActions = {
	"listen.play": tap,
	"listen.open": tap,
	"listen.close": tap,
	"listen.keep": tap,
	"organise.tagName": nameThenTap("Warm-up", "Create"),
	"organise.tagSong": tap,
	"organise.playlistName": nameThenTap("First set", "Add"),
	"quickTag.tag": tapTag,
	"quickTag.done": tap,
	"share.deleted": tap,
	"share.sure": tap,
	"export.pick": tap,
	"export.run": tap,
};

type Gesture = Extract<TourStep["advance"], { kind: "press" }>["gesture"];

/** A tutorial and how a person does its steps on the device it is for. */
interface Walked {
	tutorial: Tutorial;
	actions: StepActions;
	gestures: Readonly<Record<Gesture, StepAction>>;
	/** A plain press, on the index and on the card. */
	press: (control: Locator) => Promise<void>;
}

const WALKED: Readonly<Record<TutorialDevice, Walked>> = {
	computer: {
		tutorial: TUTORIALS.computer,
		actions: COMPUTER_ACTIONS,
		gestures: { click, contextmenu: rightClick, hold: holdDown },
		press: (control) => control.click(),
	},
	phone: {
		tutorial: TUTORIALS.phone,
		actions: PHONE_ACTIONS,
		gestures: { click: tap, contextmenu: rightClick, hold: holdDown },
		press: (control) => control.tap(),
	},
};

const actionFor = ({ actions, gestures }: Walked, step: TourStep): StepAction | null =>
	actions[step.id] ?? (step.advance.kind === "press" ? gestures[step.advance.gesture] : null);

/**
 * What keeps the walk of `device`'s tutorial from covering `steps`: a step with no way to be
 * walked, a line for a step that is gone.
 */
export function walkGaps(
	device: TutorialDevice,
	steps: readonly TourStep[] = TUTORIALS[device].steps,
): string[] {
	const walked = WALKED[device];
	const ids = new Set(steps.map((step) => step.id));
	return [
		...steps
			.filter((step) => actionFor(walked, step) === null)
			.map(
				(step) => `${step.id} ends on a state: say how it is reached in the ${device}'s actions`,
			),
		...Object.keys(walked.actions)
			.filter((id) => !ids.has(id))
			.map((id) => `${id} is in the ${device}'s actions but is no step`),
	];
}

function chapterOf({ tutorial }: Walked, id: ChapterId): Chapter {
	const chapter = chapterIn(tutorial, id);
	if (chapter === undefined) {
		const names = tutorial.chapters.map((c) => c.id).join(", ");
		throw new Error(`no chapter "${id}" on this device: ${names}`);
	}
	return chapter;
}

/** A box on screen: left, top, right and bottom, in whole pixels. */
type Edges = readonly [number, number, number, number];

interface Shown {
	/** The lit control's name in the script; null when none is lit. */
	lit: string | null;
	/** What the card says; null while it is out of sight. */
	card: string | null;
	control: Edges | null;
	/** Whether the control is drawn: not see-through, nor in anything that is. */
	drawn: boolean;
	ring: Edges | null;
	cardBox: Edges | null;
	window: Edges;
	/** What is lit or on the card that a finger could miss, where one is used. */
	tooSmall: readonly string[];
}

/** What the tutorial shows now. Runs in the page. */
function look([lit, card, ring, finger]: readonly [string, string, string, number]): Shown {
	const edgesOf = (element: Element | null): Edges | null => {
		const box = element?.getBoundingClientRect();
		return box === undefined
			? null
			: [Math.round(box.left), Math.round(box.top), Math.round(box.right), Math.round(box.bottom)];
	};
	/** Whether a press as far from the middle of `target` as a finger may land still works it. */
	const takesFinger = (target: Element): boolean => {
		const box = target.getBoundingClientRect();
		const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
		const off = finger / 2 - 1;
		return [
			[x - off, y],
			[x + off, y],
			[x, y - off],
			[x, y + off],
		].every(([across = 0, down = 0]) =>
			document.elementsFromPoint(across, down).some((element) => target.contains(element)),
		);
	};
	const control = document.querySelector(lit);
	const beside = document.querySelector<HTMLElement>(card);
	const seen =
		beside !== null && beside.style.visibility === "visible" && beside.style.opacity !== "0";
	return {
		lit: control?.getAttribute("data-tour") ?? null,
		card: seen ? beside.innerText : null,
		control: edgesOf(control),
		drawn: control?.checkVisibility({ opacityProperty: true }) ?? false,
		ring: edgesOf(document.querySelector(ring)),
		cardBox: seen ? edgesOf(beside) : null,
		window: [0, 0, innerWidth, innerHeight],
		tooSmall: matchMedia("(pointer: coarse)").matches
			? [control, ...(beside?.querySelectorAll("button") ?? [])]
					.filter((target) => target !== null && !takesFinger(target))
					.map((target) => target?.textContent?.trim() || (target?.getAttribute("data-tour") ?? ""))
			: [],
	};
}

const NOTHING_SHOWN: Shown = {
	lit: null,
	card: null,
	control: null,
	drawn: false,
	ring: null,
	cardBox: null,
	window: [0, 0, 0, 0],
	tooSmall: [],
};

/** Nothing while the window reloads, as it does going into the sandbox and out. */
async function lookAt(page: Page): Promise<Shown> {
	try {
		return await page.evaluate(look, [LIT, CARD, RING, FINGER] as const);
	} catch (failure) {
		if (String(failure).includes("Execution context was destroyed")) {
			return NOTHING_SHOWN;
		}
		throw failure;
	}
}

/** What the page shows once `ready` says yes; `null` when it never does. */
async function shownWhen(page: Page, ready: (shown: Shown) => boolean): Promise<Shown | null> {
	const until = Date.now() + STEP_TIMEOUT_MS;
	while (Date.now() < until) {
		const shown = await lookAt(page);
		if (ready(shown)) {
			return shown;
		}
		await page.waitForTimeout(POLL_MS);
	}
	return null;
}

const says = (shown: Shown, words: string) => shown.card?.includes(words) ?? false;

const overlap = (a: Edges, b: Edges) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

const within = (inner: Edges, outer: Edges) =>
	inner[0] >= outer[0] && inner[1] >= outer[1] && inner[2] <= outer[2] && inner[3] <= outer[3];

/** What is wrong with where the ring and the card are: nothing, once a person could follow them. */
function misplaced({ control, drawn, ring, cardBox, window, tooSmall }: Shown): string[] {
	if (control === null || ring === null || cardBox === null) {
		return ["the control, its ring or its card is not there"];
	}
	const around = control.map((edge, side) => edge + (side < 2 ? -HOLE_PADDING : HOLE_PADDING));
	const off = Math.max(...ring.map((edge, side) => Math.abs(edge - (around[side] ?? edge))));
	return [
		...(drawn ? [] : ["the lit control is see-through"]),
		...(off > RING_SLACK ? [`the ring is ${off} px off the lit control`] : []),
		...(overlap(control, cardBox) ? ["the card covers the lit control"] : []),
		...(within(cardBox, window) ? [] : ["the card is partly outside the window"]),
		...tooSmall.map((missed) => `a finger could miss "${missed}"`),
	];
}

/** Fails naming the step, what was waited for and what the tutorial shows instead. */
async function stall(page: Page, step: TourStep, waitedFor: string): Promise<never> {
	const shown = await lookAt(page);
	throw new Error(
		[
			`${step.id} stalled: ${waitedFor}`,
			`  page: ${new URL(page.url()).pathname}`,
			`  lit: ${shown.lit ?? "nothing"}`,
			`  card: ${shown.card === null ? "out of sight" : JSON.stringify(shown.card)}`,
			...misplaced(shown).map((fault) => `  ${fault}`),
		].join("\n"),
	);
}

/**
 * Waits for `step` to be shown as the script has it: its card, in sight and clear of its control,
 * with the ring on the control, and all of it at rest (the same at two looks in a row).
 */
async function arriveAt({ page, walked }: Walk, step: TourStep) {
	const chapter = chapterOf(walked, step.chapter);
	const inChapter = walked.tutorial.steps.filter((other) => other.chapter === step.chapter);
	const place = `${chapter.title} · ${inChapter.indexOf(step) + 1} of ${inChapter.length}`;
	let before = "";
	const shown = await shownWhen(page, (now) => {
		const atRest = JSON.stringify(now) === before;
		before = JSON.stringify(now);
		return (
			atRest &&
			now.lit === step.target &&
			says(now, place) &&
			says(now, step.text) &&
			misplaced(now).length === 0
		);
	});
	if (shown === null) {
		await stall(page, step, `its card never settled clear beside ${step.target}`);
	}
}

const describeFailure = (failure: unknown) =>
	failure instanceof Error ? (failure.message.split("\n")[0] ?? "") : String(failure);

async function act(walk: Walk, step: TourStep) {
	const { page } = walk;
	const action = actionFor(walk.walked, step);
	if (action === null) {
		throw new Error(`${step.id} has no way to be walked`);
	}
	try {
		await action(page, page.locator(`${LIT}${tourSelector(step.target)}`), step, walk);
	} catch (failure) {
		await stall(page, step, describeFailure(failure));
	}
}

/** Sees that `step` is over: the next step's card, or the end of the chapter's. */
async function movedOn({ page, walked }: Walk, step: TourStep) {
	const { steps } = walked.tutorial;
	const index = steps.indexOf(step);
	const next = endsChapter(index, steps)
		? `${chapterOf(walked, step.chapter).title}: done`
		: steps[index + 1]?.text;
	if (next === undefined) {
		throw new Error(`${step.id} is not in the script`);
	}
	if ((await shownWhen(page, (shown) => says(shown, next))) === null) {
		await stall(page, step, `it was done, but ${JSON.stringify(next)} never showed`);
	}
}

/** Where a walk runs, and who hears of its steps. */
interface Walk extends Driver {
	walked: Walked;
	/** "in-a-row" for the whole tutorial, or the chapter walked on its own. */
	name: string;
	/** What the device remembers, as the walk found it: what the walk must leave alone. */
	device: Remembered;
}

/** What is in localStorage, by key. */
type Remembered = Readonly<Record<string, string>>;

/**
 * A device whose person put away much of what the tutorial points at: the sandbox must show its
 * controls all the same.
 */
const PUT_AWAY: Remembered = {
	"manplay.sidebar-collapsed": "1",
	"manplay.sidebar.playlistsClosed": "1",
	"manplay.sidebar.smartClosed": "1",
	"manplay.sidebar.tagsClosed": "1",
	"manplay.sidebar.usbClosed": "1",
	"manplay.sidebar.backupsClosed": "1",
	"manplay.perform.view": JSON.stringify({ controls: "none" }),
};

const remembered = async (page: Page): Promise<Remembered> => {
	const all: Remembered = await page.evaluate(() => ({ ...localStorage }));
	return Object.fromEntries(Object.entries(all).filter(([key]) => key !== TUTORIAL_PROGRESS_KEY));
};

async function walkSteps(walk: Walk, id: ChapterId): Promise<string> {
	const steps = walk.walked.tutorial.steps.filter((step) => step.chapter === id);
	for (const step of steps) {
		await arriveAt(walk, step);
		await walk.onStep(step, walk.name);
		await act(walk, step);
		await movedOn(walk, step);
	}
	return `${id} ${steps.length}`;
}

/**
 * Opens the index with no chapter done, on a device with much put away, and starts `id` from its
 * row, as a person does.
 */
async function start(walk: Omit<Walk, "device">, id: ChapterId): Promise<Walk> {
	const { page, walked, baseUrl } = walk;
	const row = page
		.locator("div:has(> button)")
		.filter({ has: page.getByText(chapterOf(walked, id).title, { exact: true }) });
	const begin = row.getByRole("button");
	await page.evaluate(() => sessionStorage.clear());
	await page.goto(new URL("/getting-started", baseUrl).href, { waitUntil: "networkidle" });
	await begin.waitFor();
	await page.evaluate(
		([progress, putAway]) => {
			localStorage.removeItem(progress);
			for (const [key, value] of Object.entries(putAway)) {
				localStorage.setItem(key, value);
			}
		},
		[TUTORIAL_PROGRESS_KEY, PUT_AWAY] as const,
	);
	await page.reload();
	await begin.waitFor();
	// Leaving a page still loading its modules is an error in the console, and no fault of the app's.
	await page.waitForLoadState("networkidle");
	const device = await remembered(page);
	await walked.press(begin);
	return { ...walk, device };
}

/**
 * Goes back to the index from the last chapter's end, sees `done` chapters ticked there, and that
 * the device remembers what it did before the walk.
 */
async function finish({ page, walked, device }: Walk, done: number) {
	await walked.press(page.locator(CARD).getByRole("button", { name: "Back to the index" }));
	await page.getByText(`${done} of ${walked.tutorial.chapters.length} chapters done`).waitFor();
	const now = await remembered(page);
	const changed = [...new Set([...Object.keys(device), ...Object.keys(now)])].filter(
		(key) => device[key] !== now[key],
	);
	if (changed.length > 0) {
		throw new Error(`the sandbox changed what this device remembers: ${changed.join(", ")}`);
	}
	await page.evaluate((keys) => {
		for (const key of keys) {
			localStorage.removeItem(key);
		}
	}, Object.keys(PUT_AWAY));
}

const builtChapters = ({ tutorial: { chapters, steps } }: Walked): ChapterId[] =>
	chapters.map(({ id }) => id).filter((id) => chapterIsBuilt(id, steps));

/** Walks every chapter on one library, going from each to the next. */
async function walkInARow(walked: Walked, driver: Driver): Promise<string> {
	const [first, ...later] = builtChapters(walked);
	if (first === undefined) {
		throw new Error("no chapter has any steps");
	}
	const walk = await start({ ...driver, walked, name: "in-a-row" }, first);
	const done = [await walkSteps(walk, first)];
	for (const id of later) {
		const next = { name: `Next: ${chapterOf(walked, id).title}` };
		await walked.press(walk.page.locator(CARD).getByRole("button", next));
		done.push(await walkSteps(walk, id));
	}
	await finish(walk, done.length);
	return `in a row, steps: ${done.join(", ")}`;
}

/** Walks `id` on its own, on the library its earlier chapters would have left. */
export async function walkAlone(
	device: TutorialDevice,
	id: ChapterId,
	driver: Driver,
): Promise<string> {
	const walk = await start({ ...driver, walked: WALKED[device], name: id }, id);
	const steps = await walkSteps(walk, id);
	await finish(walk, 1);
	return `alone, steps: ${steps}`;
}

/** Every chapter in a row, then each that can be started from the index on its own. */
export async function walkEverything(device: TutorialDevice, driver: Driver): Promise<string> {
	const lines = [await walkInARow(WALKED[device], driver)];
	for (const id of builtChapters(WALKED[device])) {
		lines.push(await walkAlone(device, id, driver));
	}
	return lines.join("\n");
}

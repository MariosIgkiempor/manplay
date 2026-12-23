import { readFileSync } from "node:fs";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
	invoke: vi.fn(),
	convertFileSrc: (path: string) => path,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const {
	browseSchema,
	controlPositionSchema,
	controlSchema,
	deckSnapshotSchema,
	onPerformBrowse,
	onPerformState,
	outputChoiceSchema,
	outputDeviceSchema,
	padSchema,
	performOutputs,
	performSetOutput,
	performStart,
	performStateSchema,
	toControlPosition,
} = await import("#/lib/api.ts");
const invoked = vi.mocked(invoke);
const listened = vi.mocked(listen);

const DECK = {
	loaded: true,
	playing: true,
	position: 64.2,
	length: 361,
	cuePoint: 12,
	speed: 1.02,
	moving: 1.02,
	scratching: false,
	tempo: 0.625,
	bpm: 124.44,
	hotCues: [12, null, null, null, 64, null, null, null],
	loopRegion: { start: 64, end: 66, active: true },
	sync: false,
	keyLock: true,
	headphoneCue: false,
	level: 0.71,
	trim: 0.5,
	fader: 1,
	filter: 0.5,
	equaliser: { low: 0.3, mid: 0.5, high: 0.6 },
};

const STATE = {
	decks: [DECK, { ...DECK, playing: false, loopRegion: null, bpm: null }],
	crossfader: 0.4,
	masterLevel: [0.6, 0.58],
	effect: { on: true, depth: 0.42, beats: 0.5, channel: "two" },
	tracks: [7, null],
	controller: "DDJ-400",
	output: { name: "DDJ-400", headphones: true, unplugged: null },
	hotCuesKept: 3,
	hotCuesNotKept: null,
};

describe("controlPositionSchema and toControlPosition", () => {
	it.each([0, 0.5, 1])("takes %s", (value) => {
		expect(controlPositionSchema.parse(value)).toBe(value);
	});

	it.each([-0.01, 1.01, Number.NaN, "0.5", null])("refuses %s", (value) => {
		expect(controlPositionSchema.safeParse(value).success).toBe(false);
	});

	it.each<[value: number, position: number]>([
		[0.3, 0.3],
		[-2, 0],
		[7, 1],
		[Number.NaN, 0],
	])("makes %s into %s", (value, position) => {
		expect(toControlPosition(value)).toBe(position);
	});
});

describe("padSchema", () => {
	it.each([0, 3, 7])("takes pad %s", (pad) => {
		expect(padSchema.parse(pad)).toBe(pad);
	});

	it.each([-1, 8, 1.5, "0"])("refuses %s", (pad) => {
		expect(padSchema.safeParse(pad).success).toBe(false);
	});
});

describe("controlSchema", () => {
	it.each([
		{ kind: "play", deck: "one" },
		{ kind: "cue", deck: "two", button: "pressed" },
		{ kind: "tempo", deck: "one", position: 0.5 },
		{ kind: "equaliser", deck: "two", band: "low", position: 0 },
		{ kind: "crossfader", position: 1 },
		{ kind: "jogTurn", deck: "one", surface: "top", ticks: -12 },
		{ kind: "seek", deck: "one", position: 182.4 },
		{ kind: "hotCue", deck: "one", pad: 7, button: "released" },
		{ kind: "clearHotCue", deck: "two", pad: 0 },
		{ kind: "beatLoop", deck: "one", beats: 0.125 },
		{ kind: "beatJump", deck: "two", beats: -4 },
		{ kind: "effectToggle" },
		{ kind: "effectBeats", steps: -1 },
		{ kind: "effectChannel", channel: "master" },
	])("takes $kind", (control) => {
		expect(controlSchema.parse(control)).toEqual(control);
	});

	it.each<[name: string, control: unknown]>([
		["an unknown kind", { kind: "scratch", deck: "one" }],
		["a third deck", { kind: "play", deck: "three" }],
		["a deck control without its deck", { kind: "play" }],
		["a position past the top", { kind: "channelFader", deck: "one", position: 1.2 }],
		["a ninth pad", { kind: "hotCue", deck: "one", pad: 8, button: "pressed" }],
		["half a button", { kind: "cue", deck: "one", button: "held" }],
		["a band the mixer lacks", { kind: "equaliser", deck: "one", band: "air", position: 0.5 }],
		["a zero-beat loop", { kind: "beatLoop", deck: "one", beats: 0 }],
		["a seek before the start", { kind: "seek", deck: "one", position: -1 }],
		["part of a jog tick", { kind: "jogTurn", deck: "one", surface: "side", ticks: 0.5 }],
		["an echo on a third channel", { kind: "effectChannel", channel: "three" }],
	])("refuses %s", (_name, control) => {
		expect(controlSchema.safeParse(control).success).toBe(false);
	});
});

describe("browseSchema", () => {
	it.each([
		{ kind: "turn", steps: -3, fast: false },
		{ kind: "turn", steps: 1, fast: true },
		{ kind: "press" },
		{ kind: "load", deck: "two" },
	])("takes $kind", (action) => {
		expect(browseSchema.parse(action)).toEqual(action);
	});

	it.each<[name: string, action: unknown]>([
		["a turn without fast", { kind: "turn", steps: 1 }],
		["part of a step", { kind: "turn", steps: 0.5, fast: false }],
		["a load without a deck", { kind: "load" }],
		["an unknown kind", { kind: "shift" }],
	])("refuses %s", (_name, action) => {
		expect(browseSchema.safeParse(action).success).toBe(false);
	});
});

describe("deckSnapshotSchema", () => {
	it("takes a deck as the engine reports it", () => {
		expect(deckSnapshotSchema.parse(DECK)).toEqual(DECK);
	});

	it.each<[name: string, change: Record<string, unknown>]>([
		["seven hot cues", { hotCues: [null, null, null, null, null, null, null] }],
		["a hot cue before the start", { hotCues: [-1, null, null, null, null, null, null, null] }],
		["a BPM of 0", { bpm: 0 }],
		["a negative level", { level: -0.1 }],
		["a fader past the top", { fader: 1.5 }],
		["an equaliser without its mid", { equaliser: { low: 0.5, high: 0.5 } }],
		["a loop without whether it is on", { loopRegion: { start: 1, end: 2 } }],
	])("refuses %s", (_name, change) => {
		expect(deckSnapshotSchema.safeParse({ ...DECK, ...change }).success).toBe(false);
	});
});

describe("performStateSchema", () => {
	it("takes the decks, the mixer and the hardware", () => {
		expect(performStateSchema.parse(STATE)).toEqual(STATE);
	});

	it.each<[name: string, change: Record<string, unknown>]>([
		["no controller and no output", { controller: null, output: null }],
		["no songs on the decks", { tracks: [null, null] }],
		[
			"a chosen output unplugged",
			{ output: { name: "MacBook Pro Speakers", headphones: false, unplugged: "DDJ-400" } },
		],
		["hot cues the library refused", { hotCuesNotKept: "the database is busy" }],
	])("takes %s", (_name, change) => {
		expect(performStateSchema.safeParse({ ...STATE, ...change }).success).toBe(true);
	});

	it.each<[name: string, change: Record<string, unknown>]>([
		["one deck", { decks: [DECK] }],
		["three decks", { decks: [DECK, DECK, DECK] }],
		["one song for two decks", { tracks: [7] }],
		["a mono master", { masterLevel: [0.5] }],
		["an echo of no length", { effect: { ...STATE.effect, beats: 0 } }],
		["an output without headphones said", { output: { name: "DDJ-400", unplugged: null } }],
		[
			"an output without whether one is unplugged",
			{ output: { name: "DDJ-400", headphones: true } },
		],
		["no count of hot cues kept", { hotCuesKept: undefined }],
		["a count of hot cues kept below none", { hotCuesKept: -1 }],
		["no word on hot cues not kept", { hotCuesNotKept: undefined }],
	])("refuses %s", (_name, change) => {
		expect(performStateSchema.safeParse({ ...STATE, ...change }).success).toBe(false);
	});
});

describe("the engine's answers and events", () => {
	beforeEach(() => {
		invoked.mockReset();
		listened.mockReset();
	});

	it("starts on the output chosen and reads how the decks stand", async () => {
		invoked.mockResolvedValue(STATE);
		await expect(performStart({ kind: "automatic" })).resolves.toEqual(STATE);
		expect(invoked).toHaveBeenCalledWith("perform_start", { output: { kind: "automatic" } });
	});

	it("refuses a start answer of another shape", async () => {
		invoked.mockResolvedValue({ decks: [] });
		await expect(performStart({ kind: "automatic" })).rejects.toThrow();
	});

	it("moves to another output and reads how the decks stand", async () => {
		invoked.mockResolvedValue(STATE);
		const output = { kind: "named", name: "MacBook Pro Speakers" } as const;
		await expect(performSetOutput(output)).resolves.toEqual(STATE);
		expect(invoked).toHaveBeenCalledWith("perform_set_output", { output });
	});

	it("lists the outputs and refuses a list of another shape", async () => {
		const devices = [{ name: "DDJ-400", systemDefault: false, headphones: true }];
		invoked.mockResolvedValue(devices);
		await expect(performOutputs()).resolves.toEqual(devices);
		expect(invoked).toHaveBeenCalledWith("perform_outputs");
		invoked.mockResolvedValue([{ name: "DDJ-400" }]);
		await expect(performOutputs()).rejects.toThrow();
	});

	/** Sends `payloads` through the listener `subscribe` registers, returning what reached the handler. */
	async function delivered(
		subscribe: (handler: (value: unknown) => void) => Promise<() => void>,
		payloads: unknown[],
	): Promise<unknown[]> {
		const seen: unknown[] = [];
		listened.mockImplementation((_event, callback) => {
			for (const payload of payloads) {
				callback({ event: "", id: 0, payload });
			}
			return Promise.resolve(() => undefined);
		});
		await subscribe((value) => seen.push(value));
		return seen;
	}

	it("passes on the reports that parse and drops the rest", async () => {
		const seen = await delivered(onPerformState, [STATE, { ...STATE, crossfader: 3 }, null]);
		expect(seen).toEqual([STATE]);
		expect(listened).toHaveBeenCalledWith("perform-state", expect.any(Function));
	});

	it("passes on the browse knob's actions that parse and drops the rest", async () => {
		const seen = await delivered(onPerformBrowse, [
			{ kind: "press" },
			{ kind: "turn", steps: "1", fast: false },
		]);
		expect(seen).toEqual([{ kind: "press" }]);
		expect(listened).toHaveBeenCalledWith("perform-browse", expect.any(Function));
	});
});

describe("outputChoiceSchema", () => {
	it.each([
		{ kind: "automatic" },
		{ kind: "named", name: "MacBook Pro Speakers" },
	])("takes $kind", (choice) => {
		expect(outputChoiceSchema.parse(choice)).toEqual(choice);
	});

	it.each<[name: string, choice: unknown]>([
		["a name without its kind", { name: "DDJ-400" }],
		["a named output without a name", { kind: "named" }],
		["an empty name", { kind: "named", name: "" }],
		["an unknown kind", { kind: "speakers" }],
		["a bare word", "automatic"],
	])("refuses %s", (_name, choice) => {
		expect(outputChoiceSchema.safeParse(choice).success).toBe(false);
	});
});

describe("outputDeviceSchema", () => {
	it.each<[name: string, device: unknown]>([
		["no default said", { name: "DDJ-400", headphones: true }],
		["no headphones said", { name: "DDJ-400", systemDefault: false }],
		["a name of another type", { name: 4, systemDefault: false, headphones: true }],
	])("refuses %s", (_name, device) => {
		expect(outputDeviceSchema.safeParse(device).success).toBe(false);
	});
});

describe("the files the Rust tests read too", () => {
	const shared = (name: string): unknown =>
		JSON.parse(
			readFileSync(new URL(`../../src-tauri/src/perform/${name}`, import.meta.url), "utf8"),
		);

	it("takes the state the engine sends", () => {
		expect(performStateSchema.safeParse(shared("session/perform-state.json")).success).toBe(true);
	});

	it("sends output choices and takes output lists the engine reads and sends", () => {
		const wire = shared("wire.json") as { outputs: unknown[]; devices: unknown[] };
		expect(wire.outputs).toHaveLength(2);
		for (const output of wire.outputs) {
			expect(outputChoiceSchema.safeParse(output).error).toBeUndefined();
		}
		expect(wire.devices).toHaveLength(2);
		for (const device of wire.devices) {
			expect(outputDeviceSchema.safeParse(device).error).toBeUndefined();
		}
	});

	it("sends controls and takes browse messages the engine reads", () => {
		const wire = shared("wire.json") as { controls: unknown[]; browse: unknown[] };
		for (const control of wire.controls) {
			expect(controlSchema.safeParse(control).error).toBeUndefined();
		}
		for (const browse of wire.browse) {
			expect(browseSchema.safeParse(browse).error).toBeUndefined();
		}
	});
});

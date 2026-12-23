import { describe, expect, it } from "vitest";
import {
	actionFor,
	assign,
	type Chord,
	chordLabel,
	chordOf,
	conflictsWith,
	isCustom,
	isPlayerKey,
	type KeyPress,
	parseChord,
	parseOverrides,
	reservedFor,
	resetOne,
	resolveBindings,
	SHORTCUTS,
	unbind,
} from "#/lib/shortcuts.ts";

const press = (code: string, more: Partial<KeyPress> = {}): KeyPress => ({
	code,
	shiftKey: false,
	altKey: false,
	metaKey: false,
	ctrlKey: false,
	...more,
});

const chord = (text: string): Chord => {
	const parsed = parseChord(text);
	if (parsed === null) {
		throw new Error(text);
	}
	return parsed;
};

const defaults = resolveBindings({});

describe("chordOf", () => {
	it.each([
		{ code: "KeyK", more: {}, chord: "KeyK" },
		{ code: "KeyK", more: { metaKey: true }, chord: "mod+KeyK" },
		{ code: "KeyK", more: { ctrlKey: true }, chord: "mod+KeyK" },
		{ code: "KeyK", more: { shiftKey: true, metaKey: true }, chord: "mod+shift+KeyK" },
		{ code: "ArrowLeft", more: { altKey: true }, chord: "alt+ArrowLeft" },
		{ code: "Digit1", more: { shiftKey: true }, chord: "shift+Digit1" },
		{ code: "Space", more: {}, chord: "Space" },
	])("reads $code with $more as $chord", ({ code, more, chord: expected }) => {
		expect(chordOf(press(code, more))).toBe(expected);
	});

	it.each([
		"ShiftLeft",
		"MetaRight",
		"ControlLeft",
		"AltLeft",
		"CapsLock",
		"MediaPlayPause",
		"",
	])("ignores %s", (code) => {
		expect(chordOf(press(code))).toBeNull();
	});

	it("leaves a modifier out when asked", () => {
		const fine = press("ArrowLeft", { altKey: true, shiftKey: true });
		expect(chordOf(fine, { ignore: "shift" })).toBe("alt+ArrowLeft");
	});
});

describe("parseChord", () => {
	it.each([
		"KeyK",
		"mod+KeyK",
		"mod+alt+shift+KeyK",
		"shift+Digit1",
		"Space",
		"F12",
		"BracketLeft",
	])("accepts %s", (text) => {
		expect(parseChord(text)).toBe(text);
	});

	it.each([
		["an empty string", ""],
		["an unknown key", "KeyKK"],
		["an unknown modifier", "ctrl+KeyK"],
		["a modifier twice", "shift+shift+KeyK"],
		["modifiers out of order", "shift+mod+KeyK"],
		["a modifier alone", "mod+"],
		["a printed character", "k"],
	])("refuses %s", (_, text) => {
		expect(parseChord(text)).toBeNull();
	});
});

describe("chordLabel", () => {
	it.each([
		{ chord: "mod+shift+KeyK", mac: "⇧⌘K", windows: "Ctrl+Shift+K" },
		{ chord: "alt+ArrowLeft", mac: "⌥←", windows: "Alt+←" },
		{ chord: "shift+Comma", mac: "⇧,", windows: "Shift+," },
		{ chord: "Digit1", mac: "1", windows: "1" },
		{ chord: "Space", mac: "Space", windows: "Space" },
		{ chord: "mod+Backslash", mac: "⌘\\", windows: "Ctrl+\\" },
	])("writes $chord", ({ chord: text, mac, windows }) => {
		expect(chordLabel(chord(text), true)).toBe(mac);
		expect(chordLabel(chord(text), false)).toBe(windows);
	});
});

describe("Perform's keys", () => {
	it.each([
		{
			key: "the player's, quiet there",
			id: "perform:one:Play",
			chord: "KeyM",
			clashes: ["perform:two:JumpOn"],
		},
		{ key: "the app's own", id: "perform:one:Play", chord: "BracketLeft", clashes: [] },
		{ key: "the app's ⌘ keys", id: "perform:one:Play", chord: "mod+KeyK", clashes: ["palette"] },
		{
			key: "another deck key",
			id: "perform:one:Play",
			chord: "KeyA",
			clashes: ["perform:one:Cue"],
		},
	] as const)("clash with $key: $clashes", ({ id, chord: text, clashes }) => {
		expect(conflictsWith(defaults, id, chord(text))).toEqual(clashes);
	});

	it.each(["Digit1", "ArrowDown", "Enter"])("leave %s to the song list", (text) => {
		expect(reservedFor(chord(text), "crossfadeOne")).not.toBeNull();
		expect(reservedFor(chord(text), "pad1")).toBeNull();
	});
});

describe("defaults", () => {
	it("never give one key to two actions that can hear it", () => {
		const clashes = SHORTCUTS.flatMap((s) =>
			s.defaults.flatMap((k) =>
				conflictsWith(defaults, s.id, k).map((other) => `${s.id}/${other}: ${k}`),
			),
		);
		expect(clashes).toEqual([]);
	});

	it("never share a key between a player key and a list or file key", () => {
		const player = new Set(SHORTCUTS.filter(isPlayerKey).flatMap((s) => s.defaults));
		const shared = SHORTCUTS.filter((s) => s.scope === "list" || s.scope === "files").flatMap((s) =>
			s.defaults.filter((k) => player.has(k)).map((k) => `${s.id}: ${k}`),
		);
		expect(shared).toEqual([]);
	});

	it("do not use keys the system keeps", () => {
		const taken = SHORTCUTS.flatMap((s) => s.defaults.filter((k) => reservedFor(k, s.id) !== null));
		expect(taken).toEqual([]);
	});
});

describe("actionFor", () => {
	it.each([
		{ code: "Space", more: {}, scope: "app", id: "play", fine: false },
		{ code: "KeyK", more: { metaKey: true }, scope: "app", id: "palette", fine: false },
		{ code: "KeyM", more: { shiftKey: true }, scope: "deck", id: "metronome", fine: false },
		{ code: "Comma", more: { shiftKey: true }, scope: "deck", id: "barBack", fine: false },
		{ code: "Equal", more: { shiftKey: true }, scope: "deck", id: "zoomIn", fine: false },
		{ code: "Digit3", more: {}, scope: "deck", id: "pad3", fine: false },
		{ code: "Digit3", more: { shiftKey: true }, scope: "deck", id: "clearPad3", fine: false },
		{ code: "ArrowLeft", more: { altKey: true }, scope: "deck", id: "nudgeEarlier", fine: false },
		{
			code: "ArrowLeft",
			more: { altKey: true, shiftKey: true },
			scope: "deck",
			id: "nudgeEarlier",
			fine: true,
		},
		{ code: "ArrowUp", more: { altKey: true }, scope: "deck", id: "bpmUp", fine: false },
		{
			code: "ArrowUp",
			more: { altKey: true, shiftKey: true },
			scope: "deck",
			id: "bpmUp",
			fine: true,
		},
		{ code: "ArrowLeft", more: { shiftKey: true }, scope: "deck", id: "barEarlier", fine: false },
		{ code: "KeyZ", more: { metaKey: true }, scope: "app", id: "undo", fine: false },
		{ code: "KeyZ", more: { ctrlKey: true }, scope: "app", id: "undo", fine: false },
		{
			code: "KeyZ",
			more: { metaKey: true, shiftKey: true },
			scope: "app",
			id: "redo",
			fine: false,
		},
		{ code: "KeyY", more: { ctrlKey: true }, scope: "app", id: "redo", fine: false },
		{ code: "KeyS", more: { metaKey: true }, scope: "app", id: "save", fine: false },
		{ code: "KeyJ", more: {}, scope: "files", id: "fileNext", fine: false },
		{ code: "KeyL", more: { shiftKey: true }, scope: "files", id: "fileTags", fine: false },
		{ code: "Backspace", more: { metaKey: true }, scope: "files", id: "fileDelete", fine: false },
		{ code: "Escape", more: {}, scope: "files", id: "fileClear", fine: false },
		{ code: "Slash", more: {}, scope: "app", id: "pageSearch", fine: false },
		{ code: "KeyF", more: { metaKey: true }, scope: "app", id: "pageSearch", fine: false },
		{ code: "Comma", more: { metaKey: true }, scope: "app", id: "settings", fine: false },
		{ code: "Comma", more: { ctrlKey: true }, scope: "app", id: "settings", fine: false },
		{ code: "KeyE", more: {}, scope: "app", id: "waveform", fine: false },
		{ code: "KeyA", more: {}, scope: "app", id: "addPlaying", fine: false },
		{ code: "ArrowRight", more: { metaKey: true }, scope: "app", id: "playerNext", fine: false },
		{ code: "ArrowLeft", more: { ctrlKey: true }, scope: "app", id: "playerPrev", fine: false },
		{ code: "BracketLeft", more: { metaKey: true }, scope: "app", id: "back", fine: false },
		{ code: "KeyJ", more: {}, scope: "list", id: "listNext", fine: false },
		{ code: "ArrowUp", more: {}, scope: "list", id: "listPrev", fine: false },
		{ code: "KeyJ", more: { shiftKey: true }, scope: "list", id: "listExtendNext", fine: false },
		{ code: "KeyG", more: { shiftKey: true }, scope: "list", id: "listLast", fine: false },
		{ code: "KeyL", more: {}, scope: "list", id: "listOpen", fine: false },
		{ code: "KeyX", more: {}, scope: "list", id: "listSelect", fine: false },
		{ code: "KeyA", more: { metaKey: true }, scope: "list", id: "listSelectAll", fine: false },
		{ code: "KeyB", more: { metaKey: true }, scope: "app", id: "sidebar", fine: false },
		{ code: "KeyB", more: { metaKey: true, altKey: true }, scope: "app", id: "panel", fine: false },
		{ code: "KeyP", more: {}, scope: "list", id: "listPlayNext", fine: false },
		{ code: "KeyP", more: { shiftKey: true }, scope: "list", id: "listQueue", fine: false },
		{ code: "KeyE", more: { metaKey: true }, scope: "list", id: "listEdit", fine: false },
		{ code: "KeyF", more: {}, scope: "app", id: "revealPlaying", fine: false },
		{ code: "Digit1", more: { metaKey: true }, scope: "app", id: "goLibrary", fine: false },
		{ code: "Digit5", more: { ctrlKey: true }, scope: "app", id: "goExport", fine: false },
		{
			code: "ArrowLeft",
			more: { metaKey: true, shiftKey: true },
			scope: "app",
			id: "seekBack",
			fine: false,
		},
		{
			code: "ArrowRight",
			more: { ctrlKey: true, shiftKey: true },
			scope: "app",
			id: "seekForward",
			fine: false,
		},
	] as const)("reads $code $more in $scope as $id", ({ code, more, scope, id, fine }) => {
		expect(actionFor(defaults, press(code, more), scope)).toEqual({ id, fine });
	});

	it.each([
		{ why: "a deck key in the app scope", code: "KeyT", more: {}, scope: "app" },
		{ why: "a bare arrow, the lists'", code: "ArrowUp", more: {}, scope: "deck" },
		{ why: "⌘ with a deck letter", code: "KeyK", more: { metaKey: true }, scope: "deck" },
		{ why: "⌥ where it is not a finer step", code: "KeyD", more: { altKey: true }, scope: "deck" },
		{ why: "a pad past H", code: "Digit9", more: {}, scope: "deck" },
	] as const)("finds nothing for $why", ({ code, more, scope }) => {
		expect(actionFor(defaults, press(code, more), scope)).toBeNull();
	});

	it("follows a key chosen in place of the default", () => {
		const moved = resolveBindings({ metronome: [chord("KeyK")] });
		expect(actionFor(moved, press("KeyK"), "deck")?.id).toBe("metronome");
		expect(actionFor(moved, press("KeyM", { shiftKey: true }), "deck")).toBeNull();
	});

	it("prefers a key bound as pressed over another action's finer step", () => {
		const bare = resolveBindings({ nudgeEarlier: [chord("ArrowLeft")] });
		const shifted = press("ArrowLeft", { shiftKey: true });
		expect(actionFor(bare, shifted, "deck")).toEqual({ id: "barEarlier", fine: false });
		const freed = resolveBindings({ nudgeEarlier: [chord("ArrowLeft")], barEarlier: [] });
		expect(actionFor(freed, shifted, "deck")).toEqual({ id: "nudgeEarlier", fine: true });
	});
});

describe("editing keys", () => {
	it("names the action a key is taken by", () => {
		expect(conflictsWith(defaults, "tap", chord("shift+KeyM"))).toEqual(["metronome"]);
		expect(conflictsWith(defaults, "metronome", chord("shift+KeyM"))).toEqual([]);
	});

	it("takes the key from the action that had it", () => {
		const next = resolveBindings(assign({}, "tap", chord("shift+KeyM"), chord("KeyT")));
		expect(next.get("tap")).toEqual(["shift+KeyM"]);
		expect(next.get("metronome")).toEqual([]);
	});

	it("adds a second key when replacing nothing", () => {
		const next = resolveBindings(assign({}, "tap", chord("KeyY"), null));
		expect(next.get("tap")).toEqual(["KeyT", "KeyY"]);
	});

	it("removes one key, and resets to the defaults", () => {
		const removed = unbind({}, "zoomIn", chord("shift+Equal"));
		expect(resolveBindings(removed).get("zoomIn")).toEqual(["Equal"]);
		expect(isCustom(resolveBindings(removed), "zoomIn")).toBe(true);
		const reset = resetOne(removed, "zoomIn");
		expect(isCustom(resolveBindings(reset), "zoomIn")).toBe(false);
	});

	it.each([
		{ text: "mod+KeyC", id: "tap", what: "Copy" },
		{ text: "mod+KeyC", id: "palette", what: "Copy" },
		{ text: "mod+KeyC", id: "fileCut", what: null },
		{ text: "mod+KeyQ", id: "fileCut", what: "Quit" },
		{ text: "Tab", id: "play", what: "Moving between controls" },
		{ text: "mod+KeyZ", id: "tap", what: null },
		{ text: "mod+KeyA", id: "listSelectAll", what: null },
		{ text: "mod+KeyA", id: "waveform", what: "Select all" },
		{ text: "mod+Comma", id: "settings", what: null },
	] as const)("warns that $text for $id is $what", ({ text, id, what }) => {
		expect(reservedFor(chord(text), id)).toBe(what);
	});

	it.each([
		{
			why: "a grid key and list and file keys: the player's are heard everywhere",
			id: "metronome",
			key: "KeyJ",
			others: ["listNext", "fileNext"],
		},
		{ why: "a list key and Space for play", id: "listSelect", key: "Space", others: ["play"] },
		{ why: "a file key and Space for play", id: "fileOpen", key: "Space", others: ["play"] },
		{ why: "a list key and a player key", id: "listOpen", key: "KeyE", others: ["waveform"] },
		{
			why: "file keys and keys that work anywhere",
			id: "fileNext",
			key: "mod+KeyK",
			others: ["palette"],
		},
		{ why: "app and grid keys", id: "play", key: "shift+KeyM", others: ["metronome"] },
		{ why: "two file keys", id: "fileCut", key: "KeyY", others: ["fileCopy"] },
		{ why: "a bare anywhere key and a file key", id: "fileFilter", key: "Slash", others: [] },
		{ why: "a bare anywhere key and a list key", id: "listNext", key: "Slash", others: [] },
		{
			why: "list keys and ⌘ keys that work anywhere",
			id: "listNext",
			key: "mod+KeyF",
			others: ["pageSearch"],
		},
		{ why: "list and grid keys", id: "listPrev", key: "KeyT", others: ["tap"] },
		{
			why: "list keys and other app keys, never heard together",
			id: "listNext",
			key: "BracketRight",
			others: [],
		},
		{ why: "list and file keys, never focused together", id: "listNext", key: "KeyN", others: [] },
		{ why: "two list keys", id: "listPlay", key: "KeyX", others: ["listSelect"] },
		{ why: "app keys and grid keys", id: "waveform", key: "KeyT", others: ["tap"] },
	] as const)("finds clashes between $why", ({ id, key, others }) => {
		expect(conflictsWith(defaults, id, chord(key))).toEqual(others);
	});
});

describe("parseOverrides", () => {
	it("reads keys saved on this computer", () => {
		expect(parseOverrides('{"tap":["KeyY"],"metronome":[]}')).toEqual({
			tap: ["KeyY"],
			metronome: [],
		});
	});

	it.each([
		["nothing saved", null],
		["broken JSON", "{"],
		["a list", '["KeyY"]'],
		["a number", "3"],
		["keys that are not lists", '{"tap":"KeyY"}'],
	])("reads %s as no changes", (_, json) => {
		expect(parseOverrides(json)).toEqual({});
	});

	it.each([
		["an action this version lacks", '{"tap":["KeyY"],"teleport":["KeyQ"]}'],
		["an action with an unreadable key", '{"tap":["KeyY"],"snap":["nope"]}'],
	])("keeps the rest when it meets %s", (_, json) => {
		expect(parseOverrides(json)).toEqual({ tap: ["KeyY"] });
	});

	it("drops a key listed twice", () => {
		expect(parseOverrides('{"tap":["KeyY","KeyY"]}')).toEqual({ tap: ["KeyY"] });
	});
});

import { z } from "zod";
import { TRASH } from "#/lib/platform.ts";

/**
 * One key combination, written the same way everywhere: the modifiers held (`mod` is ⌘ on a Mac
 * and Ctrl on Windows, either is accepted on both) then the physical key as the browser names it
 * (`KeyK`, `Digit1`, `ArrowLeft`), e.g. `mod+shift+KeyK`. Keys are read by place on the keyboard,
 * so a binding stays put whatever the key prints.
 */
export type Chord = string & { readonly __brand: "Chord" };

/** What a key press says about itself; the fields of a DOM `KeyboardEvent` that matter here. */
export interface KeyPress {
	code: string;
	shiftKey: boolean;
	altKey: boolean;
	metaKey: boolean;
	ctrlKey: boolean;
}

const MODIFIERS = ["mod", "alt", "shift"] as const;
export type Modifier = (typeof MODIFIERS)[number];

/** Keys pressed on their own say nothing: they are only held for another key. */
const MODIFIER_CODES = new Set([
	"MetaLeft",
	"MetaRight",
	"ControlLeft",
	"ControlRight",
	"AltLeft",
	"AltRight",
	"ShiftLeft",
	"ShiftRight",
	"CapsLock",
	"Fn",
	"FnLock",
]);

/** Keys a binding can use: letters, digits, punctuation, arrows and the named keys. */
const CODE =
	/^(Key[A-Z]|Digit\d|Numpad\w+|F\d{1,2}|Arrow(Left|Right|Up|Down)|Space|Enter|Escape|Backspace|Delete|Tab|Home|End|PageUp|PageDown|Comma|Period|Slash|Backslash|BracketLeft|BracketRight|Semicolon|Quote|Backquote|Equal|Minus|IntlBackslash)$/;

function makeChord(modifiers: ReadonlySet<Modifier>, code: string): Chord {
	return [...MODIFIERS.filter((m) => modifiers.has(m)), code].join("+") as Chord;
}

/**
 * The chord a key press makes, or null for a modifier on its own or a key that cannot be bound.
 * `ignore` leaves a held modifier out.
 */
export function chordOf(e: KeyPress, { ignore }: { ignore?: Modifier } = {}): Chord | null {
	if (MODIFIER_CODES.has(e.code) || !CODE.test(e.code)) {
		return null;
	}
	const held = new Set<Modifier>();
	if (e.metaKey || e.ctrlKey) {
		held.add("mod");
	}
	if (e.altKey) {
		held.add("alt");
	}
	if (e.shiftKey) {
		held.add("shift");
	}
	if (ignore) {
		held.delete(ignore);
	}
	return makeChord(held, e.code);
}

/** A chord read back from storage, or null when it is not one. */
export function parseChord(text: string): Chord | null {
	const parts = text.split("+");
	const code = parts.pop() ?? "";
	const modifiers = new Set<Modifier>();
	for (const part of parts) {
		const modifier = MODIFIERS.find((m) => m === part);
		if (!modifier || modifiers.has(modifier)) {
			return null;
		}
		modifiers.add(modifier);
	}
	if (!CODE.test(code)) {
		return null;
	}
	const chord = makeChord(modifiers, code);
	// One spelling per chord, so two bindings of the same keys compare equal.
	return chord === text ? chord : null;
}

const KEY_NAMES: Record<string, string> = {
	Space: "Space",
	Enter: "↵",
	Escape: "Esc",
	Backspace: "⌫",
	Delete: "Del",
	Tab: "Tab",
	ArrowLeft: "←",
	ArrowRight: "→",
	ArrowUp: "↑",
	ArrowDown: "↓",
	Comma: ",",
	Period: ".",
	Slash: "/",
	Backslash: "\\",
	BracketLeft: "[",
	BracketRight: "]",
	Semicolon: ";",
	Quote: "'",
	Backquote: "`",
	Equal: "=",
	Minus: "-",
	IntlBackslash: "§",
	PageUp: "Page Up",
	PageDown: "Page Down",
};

/** A key's name on a US keyboard: `KeyK` → `K`, `Digit1` → `1`, `Comma` → `,`. */
function keyName(code: string): string {
	return KEY_NAMES[code] ?? code.replace(/^(Key|Digit)/, "").replace(/^Numpad/, "Num ");
}

/** Modifier keys held, as booleans; what a recorder shows while keys are down. */
export interface Held {
	mod: boolean;
	alt: boolean;
	shift: boolean;
}

/** The held modifiers as keycaps, in the platform's order: `⌥ ⇧ ⌘` on a Mac, `Ctrl Shift Alt`. */
export function modifierCaps(held: Held, mac: boolean): string[] {
	const caps = mac
		? [held.alt && "⌥", held.shift && "⇧", held.mod && "⌘"]
		: [held.mod && "Ctrl", held.shift && "Shift", held.alt && "Alt"];
	return caps.filter((cap): cap is string => cap !== false);
}

/** A chord as keycaps: `["⇧", "⌘", "K"]` on a Mac, `["Ctrl", "Shift", "K"]` on Windows. */
export function chordParts(chord: Chord, mac: boolean): string[] {
	const parts = chord.split("+");
	const key = keyName(parts.pop() ?? "");
	const held = new Set(parts);
	return [
		...modifierCaps({ mod: held.has("mod"), alt: held.has("alt"), shift: held.has("shift") }, mac),
		key,
	];
}

/** How a chord reads: `⇧⌘K` on a Mac, `Ctrl+Shift+K` on Windows. */
export function chordLabel(chord: Chord, mac: boolean): string {
	return chordParts(chord, mac).join(mac ? "" : "+");
}

/**
 * Where a shortcut works: `app` on every page; `deck` while the waveform above the player is
 * shown; `perform` on the performance page, whose keys come before every other there; `files` in
 * the file browser; `list` in a song list with a cursor. App and deck keys
 * listen at once, so they share one set of keys. The player's keys (`isPlayerKey`) come first
 * wherever the focus is, so no file browser or song list key may share one. Otherwise the file
 * browser or a song list comes first for its own keys (`key-routing.ts`) and leaves the rest to
 * the app; ⌘ keys of `anywhere` app actions are meant to work there too, so those must not clash
 * with it.
 */
export type ShortcutScope = "app" | "deck" | "perform" | "files" | "list";

/** Scopes heard ahead of the app and the deck while they are in use. */
const FOCUSED_SCOPES: ReadonlySet<ShortcutScope> = new Set(["files", "list", "perform"]);

const PADS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const PAD_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"] as const;
type Pad = (typeof PADS)[number];

/** Every action a key can be bound to. */
export type ShortcutId =
	| AppShortcutId
	| DeckShortcutId
	| PerformShortcutId
	| FileShortcutId
	| ListShortcutId;

/** The actions that work on every page. */
export type AppShortcutId =
	| "undo"
	| "redo"
	| "save"
	| "play"
	| "palette"
	| "pageSearch"
	| "sidebar"
	| "panel"
	| "prevSong"
	| "nextSong"
	| "playerPrev"
	| "playerNext"
	| "shuffle"
	| "repeat"
	| "mute"
	| "queue"
	| "waveform"
	| "addPlaying"
	| "back"
	| "forward"
	| "settings"
	| "shortcuts"
	| "revealPlaying"
	| "seekBack"
	| "seekForward"
	| "goLibrary"
	| "goFiles"
	| "goMetadata"
	| "goImport"
	| "goExport"
	| "taggingNext"
	| "taggingPrev";

/** The grid editor's actions, while the waveform above the player shows. */
export type DeckShortcutId =
	| "beatBack"
	| "beatOn"
	| "barBack"
	| "barOn"
	| "zoomIn"
	| "zoomOut"
	| "zoomReset"
	| "zoom"
	| "downbeat"
	| "nudgeEarlier"
	| "nudgeLater"
	| "barEarlier"
	| "barLater"
	| "bpmUp"
	| "bpmDown"
	| "tap"
	| "roundBpm"
	| "metronome"
	| "start"
	| "snap"
	| "help"
	| `pad${Pad}`
	| `clearPad${Pad}`;

/**
 * What a key does to a deck of the performance page, and its keys on deck one and deck two: the
 * left half of the keyboard is deck one, the right half deck two, each row in the same order.
 */
const PERFORM_DECK_KEYS = {
	Cue: { label: "Cue", keys: ["KeyA", "KeyH"] },
	Play: { label: "Play or pause", keys: ["KeyS", "KeyJ"] },
	Sync: { label: "Sync", keys: ["KeyD", "KeyK"] },
	Loop: { label: "Loop 4 beats, or leave the loop", keys: ["KeyF", "KeyL"] },
	Headphones: { label: "Headphone cue", keys: ["KeyG", "Semicolon"] },
	KeyLock: { label: "Key lock", keys: ["shift+KeyD", "shift+KeyK"] },
	PadA: { label: "Set or play hot cue A", keys: ["KeyQ", "KeyU"] },
	PadB: { label: "Set or play hot cue B", keys: ["KeyW", "KeyI"] },
	PadC: { label: "Set or play hot cue C", keys: ["KeyE", "KeyO"] },
	PadD: { label: "Set or play hot cue D", keys: ["KeyR", "KeyP"] },
	ClearA: { label: "Clear hot cue A", keys: ["shift+KeyQ", "shift+KeyU"] },
	ClearB: { label: "Clear hot cue B", keys: ["shift+KeyW", "shift+KeyI"] },
	ClearC: { label: "Clear hot cue C", keys: ["shift+KeyE", "shift+KeyO"] },
	ClearD: { label: "Clear hot cue D", keys: ["shift+KeyR", "shift+KeyP"] },
	JumpBack: { label: "Back 4 beats", keys: ["KeyZ", "KeyN"] },
	JumpOn: { label: "On 4 beats", keys: ["KeyX", "KeyM"] },
	LoopHalve: { label: "Halve the loop", keys: ["KeyC", "Comma"] },
	LoopDouble: { label: "Double the loop", keys: ["KeyV", "Period"] },
	NudgeBack: { label: "Nudge back", keys: ["shift+KeyZ", "shift+KeyN"] },
	NudgeOn: { label: "Nudge on", keys: ["shift+KeyX", "shift+KeyM"] },
} as const;
export type PerformDeckAction = keyof typeof PERFORM_DECK_KEYS;
const PERFORM_DECK_ACTIONS = Object.keys(PERFORM_DECK_KEYS) as PerformDeckAction[];
type PerformDeck = "one" | "two";

export type PerformDeckShortcutId = `perform:${PerformDeck}:${PerformDeckAction}`;
/** The performance page's actions. */
export type PerformShortcutId =
	| PerformDeckShortcutId
	| "crossfadeOne"
	| "crossfadeTwo"
	| "crossfadeCentre";

export const performShortcut = (
	deck: PerformDeck,
	action: PerformDeckAction,
): PerformDeckShortcutId => `perform:${deck}:${action}`;

const PERFORM_DECK_SHORTCUTS: ReadonlyMap<
	ShortcutId,
	{ deck: PerformDeck; action: PerformDeckAction }
> = new Map(
	(["one", "two"] as const).flatMap((deck) =>
		PERFORM_DECK_ACTIONS.map(
			(action) => [performShortcut(deck, action), { deck, action }] as const,
		),
	),
);

/** The deck a shortcut works and what it does to it; null for one that is not a deck's. */
export const performDeckShortcut = (id: ShortcutId) => PERFORM_DECK_SHORTCUTS.get(id) ?? null;

/** A focused song list's actions. */
export type ListShortcutId =
	| "listNext"
	| "listPrev"
	| "listExtendNext"
	| "listExtendPrev"
	| "listFirst"
	| "listLast"
	| "listPlay"
	| "listOpen"
	| "listBack"
	| "listSelect"
	| "listSelectAll"
	| "listClear"
	| "listRename"
	| "listPlayNext"
	| "listQueue"
	| "listEdit";

/** The file browser's actions. */
export type FileShortcutId =
	| "fileNext"
	| "filePrev"
	| "fileOpenFolder"
	| "fileCloseFolder"
	| "fileOpen"
	| "fileGoInto"
	| "fileUp"
	| "fileFirst"
	| "fileLast"
	| "fileFilter"
	| "fileMatchNext"
	| "fileMatchPrev"
	| "fileNewFolder"
	| "fileRename"
	| "fileCut"
	| "fileCopy"
	| "filePaste"
	| "fileDelete"
	| "fileSelectAll"
	| "fileClear"
	| "fileNextIssue"
	| "filePrevIssue"
	| "fileIssue"
	| "fileFix"
	| "fileTags"
	| "fileHelp";

export interface ShortcutDef {
	id: ShortcutId;
	label: string;
	group: string;
	scope: ShortcutScope;
	defaults: readonly Chord[];
	/** Held with this modifier the action takes a finer step, so it is not part of its keys. */
	fineWith?: "shift";
	/**
	 * Its ⌘ keys work even while typing in a field or in a list, like ⌘K. Keys without ⌘ never do
	 * from a field: they would take a letter from it.
	 */
	anywhere?: true;
}

/** The app's actions that work the player, besides the grid editor's (`deck`). */
const PLAYER_ACTIONS: ReadonlySet<ShortcutId> = new Set<AppShortcutId>([
	"play",
	"playerPrev",
	"playerNext",
	"seekBack",
	"seekForward",
	"mute",
	"shuffle",
	"repeat",
	"queue",
	"waveform",
	"addPlaying",
	"revealPlaying",
]);

/**
 * Whether an action is one of the player's keys: the player's and the grid editor's. They mean the
 * same wherever the focus is, so they come before every pane and list (`key-routing.ts`), a list
 * or the file browser lets them pass, and they clash with list and file keys too.
 */
export function isPlayerKey(def: ShortcutDef): boolean {
	return def.scope === "deck" || PLAYER_ACTIONS.has(def.id);
}

/** A text field has its own undo and redo, so those stay with it while typing. */
const FIELDS_OWN: ReadonlySet<ShortcutId> = new Set<ShortcutId>(["undo", "redo"]);

/** Whether an action's ⌘ keys run while typing in a field (`anywhere`, but not the field's own). */
export function worksWhileTyping(def: ShortcutDef): boolean {
	return def.anywhere === true && !FIELDS_OWN.has(def.id);
}

const c = (text: string): Chord => {
	const chord = parseChord(text);
	if (chord === null) {
		throw new Error(`Not a chord: ${text}`);
	}
	return chord;
};

const define = (
	id: ShortcutId,
	group: string,
	scope: ShortcutScope,
	label: string,
	defaults: readonly string[],
	extra: Pick<ShortcutDef, "fineWith" | "anywhere"> = {},
): ShortcutDef => ({ id, group, scope, label, defaults: defaults.map(c), ...extra });

const FINE = { fineWith: "shift" } as const;
const ANYWHERE = { anywhere: true } as const;

/** Every bindable shortcut with its keys out of the box, in the order Settings lists them. */
export const SHORTCUTS: readonly ShortcutDef[] = [
	define("play", "Anywhere", "app", "Play / pause", ["Space"]),
	define("palette", "Anywhere", "app", "Search everything", ["mod+KeyK"], ANYWHERE),
	define("pageSearch", "Anywhere", "app", "Search this page", ["mod+KeyF", "Slash"], ANYWHERE),
	define("sidebar", "Anywhere", "app", "Fold the sidebar", ["mod+KeyB", "mod+Backslash"], ANYWHERE),
	define("panel", "Anywhere", "app", "Close or reopen the side panel", ["mod+alt+KeyB"], ANYWHERE),
	define("undo", "Anywhere", "app", "Undo", ["mod+KeyZ"], ANYWHERE),
	define("redo", "Anywhere", "app", "Redo", ["mod+shift+KeyZ", "mod+KeyY"], ANYWHERE),
	define("save", "Anywhere", "app", "Save edits now", ["mod+KeyS"], ANYWHERE),
	define("prevSong", "Anywhere", "app", "Previous song in the side panel", ["BracketLeft"]),
	define("nextSong", "Anywhere", "app", "Next song in the side panel", ["BracketRight"]),
	define("playerPrev", "Anywhere", "app", "Play the previous song", ["mod+ArrowLeft"]),
	define("playerNext", "Anywhere", "app", "Play the next song", ["mod+ArrowRight"]),
	define("shuffle", "Anywhere", "app", "Shuffle on or off", ["shift+KeyS"]),
	define("repeat", "Anywhere", "app", "Repeat the queue, the song, or nothing", ["shift+KeyR"]),
	define("mute", "Anywhere", "app", "Mute or unmute", ["KeyM"]),
	define("queue", "Anywhere", "app", "Show what plays next", ["KeyQ"]),
	define("waveform", "Anywhere", "app", "Show or hide the grid editor", ["KeyE"]),
	define("addPlaying", "Anywhere", "app", "Add the playing song to a playlist or tag", ["KeyA"]),
	define("revealPlaying", "Anywhere", "app", "Find the playing song in the list", ["KeyF"]),
	define("seekBack", "Anywhere", "app", "Skip back 10 seconds", ["mod+shift+ArrowLeft"]),
	define("seekForward", "Anywhere", "app", "Skip forward 10 seconds", ["mod+shift+ArrowRight"]),

	define("taggingNext", "Tagging while listening", "app", "Next song", ["KeyN"]),
	define("taggingPrev", "Tagging while listening", "app", "Back a song", ["shift+KeyN"]),

	define("goLibrary", "Go to", "app", "Library", ["mod+Digit1"], ANYWHERE),
	define("goFiles", "Go to", "app", "Files", ["mod+Digit2"], ANYWHERE),
	define("goMetadata", "Go to", "app", "Metadata", ["mod+Digit3"], ANYWHERE),
	define("goImport", "Go to", "app", "Import", ["mod+Digit4"], ANYWHERE),
	define("goExport", "Go to", "app", "Remote Library", ["mod+Digit5"], ANYWHERE),
	define("settings", "Go to", "app", "Settings", ["mod+Comma"], ANYWHERE),
	define("shortcuts", "Go to", "app", "Every shortcut", ["mod+Slash"], ANYWHERE),
	define("back", "Go to", "app", "Back", ["mod+BracketLeft"], ANYWHERE),
	define("forward", "Go to", "app", "Forward", ["mod+BracketRight"], ANYWHERE),

	define("listNext", "Song lists", "list", "Next song; in a grid, the row below", [
		"ArrowDown",
		"KeyJ",
	]),
	define("listPrev", "Song lists", "list", "Previous song; in a grid, the row above", [
		"ArrowUp",
		"KeyK",
	]),
	define("listExtendNext", "Song lists", "list", "Select down", ["shift+ArrowDown", "shift+KeyJ"]),
	define("listExtendPrev", "Song lists", "list", "Select up", ["shift+ArrowUp", "shift+KeyK"]),
	define("listFirst", "Song lists", "list", "First song (g: press twice)", ["Home", "KeyG"]),
	define("listLast", "Song lists", "list", "Last song", ["End", "shift+KeyG"]),
	define("listPlay", "Song lists", "list", "Play from this song", ["Enter", "KeyO"]),
	define("listOpen", "Song lists", "list", "Open in the side panel; in a grid, the next one", [
		"ArrowRight",
		"KeyL",
	]),
	define("listBack", "Song lists", "list", "In a grid of albums or artists, the previous one", [
		"ArrowLeft",
		"KeyH",
	]),
	define("listSelect", "Song lists", "list", "Select or unselect", ["KeyX"]),
	define("listSelectAll", "Song lists", "list", "Select all", ["mod+KeyA"]),
	define("listClear", "Song lists", "list", "Clear the selection", ["Escape"]),
	define("listRename", "Song lists", "list", "Rename", ["F2"]),
	define("listPlayNext", "Song lists", "list", "Play next", ["KeyP"]),
	define("listQueue", "Song lists", "list", "Add to the queue", ["shift+KeyP"]),
	define("listEdit", "Song lists", "list", "Edit metadata", ["mod+KeyE"]),

	define("beatBack", "Move", "deck", "Back one beat", ["Comma"]),
	define("beatOn", "Move", "deck", "On one beat", ["Period"]),
	define("barBack", "Move", "deck", "Back one bar", ["shift+Comma"]),
	define("barOn", "Move", "deck", "On one bar", ["shift+Period"]),
	define("zoomIn", "Move", "deck", "Zoom the waveform in", ["Equal", "shift+Equal"]),
	define("zoomOut", "Move", "deck", "Zoom the waveform out", ["Minus", "shift+Minus"]),
	define("zoomReset", "Move", "deck", "Reset the zoom", ["Digit0"]),
	define("zoom", "Move", "deck", "Cycle the zoom presets", ["KeyZ"]),

	define("downbeat", "Beat grid", "deck", "Make the playhead beat 1", ["KeyD"]),
	define(
		"nudgeEarlier",
		"Beat grid",
		"deck",
		"Move the grid 10 ms earlier",
		["alt+ArrowLeft"],
		FINE,
	),
	define("nudgeLater", "Beat grid", "deck", "Move the grid 10 ms later", ["alt+ArrowRight"], FINE),
	define("barEarlier", "Beat grid", "deck", "Beat 1 a beat earlier", ["shift+ArrowLeft"]),
	define("barLater", "Beat grid", "deck", "Beat 1 a beat later", ["shift+ArrowRight"]),
	define("bpmUp", "Beat grid", "deck", "Tempo up 0.1 BPM", ["alt+ArrowUp"], FINE),
	define("bpmDown", "Beat grid", "deck", "Tempo down 0.1 BPM", ["alt+ArrowDown"], FINE),
	define("tap", "Beat grid", "deck", "Tap the tempo", ["KeyT"]),
	define("roundBpm", "Beat grid", "deck", "Round the tempo to a whole BPM", ["KeyR"]),
	define("metronome", "Beat grid", "deck", "Metronome on the beats", ["shift+KeyM"]),

	define("start", "Cues", "deck", "Start the song at the playhead", ["KeyC"]),
	define("snap", "Cues", "deck", "Snap new cues to the beat", ["KeyS"]),
	...PADS.map((n) =>
		define(`pad${n}`, "Cues", "deck", `Set or jump to hot cue ${PAD_LETTERS[n - 1]}`, [
			`Digit${n}`,
		]),
	),
	...PADS.map((n) =>
		define(`clearPad${n}`, "Cues", "deck", `Clear hot cue ${PAD_LETTERS[n - 1]}`, [
			`shift+Digit${n}`,
		]),
	),
	define("help", "Cues", "deck", "Show the grid editor's shortcuts", ["shift+Slash"]),

	...[...PERFORM_DECK_SHORTCUTS].map(([id, { deck, action }]) => {
		const { label, keys } = PERFORM_DECK_KEYS[action];
		const [name, key] = deck === "one" ? ["Deck 1", keys[0]] : ["Deck 2", keys[1]];
		return define(id, name, "perform", `${label}, ${name.toLowerCase()}`, [key]);
	}),
	define("crossfadeOne", "Mixer", "perform", "Crossfader towards deck 1", ["Minus"]),
	define("crossfadeTwo", "Mixer", "perform", "Crossfader towards deck 2", ["Equal"]),
	define("crossfadeCentre", "Mixer", "perform", "Crossfader to the centre", ["Digit0"]),

	define("fileNext", "Move around", "files", "Next item", ["ArrowDown", "KeyJ"]),
	define("filePrev", "Move around", "files", "Previous item", ["ArrowUp", "KeyK"]),
	define("fileOpenFolder", "Move around", "files", "Open folder", ["ArrowRight"]),
	define("fileCloseFolder", "Move around", "files", "Close folder", [
		"ArrowLeft",
		"KeyH",
		"shift+KeyH",
	]),
	define("fileGoInto", "Move around", "files", "Open folder, or go into it", ["KeyL"]),
	define("fileOpen", "Move around", "files", "Go into folder, or play song", ["Enter", "KeyO"]),
	define("fileUp", "Move around", "files", "Up one folder", ["Backspace"]),
	define("fileFirst", "Move around", "files", "First item (press twice)", ["KeyG"]),
	define("fileLast", "Move around", "files", "Last item", ["shift+KeyG"]),
	define("fileFilter", "Move around", "files", "Filter this folder", ["Slash"]),
	define("fileMatchNext", "Move around", "files", "Next match", ["KeyN"]),
	define("fileMatchPrev", "Move around", "files", "Previous match", ["shift+KeyN"]),
	define("fileClear", "Move around", "files", "Clear the selection, then the filter", ["Escape"]),

	define("fileNewFolder", "Organize", "files", "New folder", ["mod+KeyN"]),
	define("fileRename", "Organize", "files", "Rename", ["F2"]),
	define("fileCut", "Organize", "files", "Cut", ["mod+KeyX", "KeyX"]),
	define("fileCopy", "Organize", "files", "Copy", ["mod+KeyC", "KeyY"]),
	define("filePaste", "Organize", "files", "Paste", ["mod+KeyV", "KeyP"]),
	define("fileDelete", "Organize", "files", `Move to ${TRASH}`, ["mod+Backspace", "Delete"]),
	define("fileSelectAll", "Organize", "files", "Select all", ["mod+KeyA"]),

	define("fileNextIssue", "Fix and tag", "files", "Next issue", ["BracketRight"]),
	define("filePrevIssue", "Fix and tag", "files", "Previous issue", ["BracketLeft"]),
	define("fileIssue", "Fix and tag", "files", "Show the issue", ["KeyI"]),
	define("fileFix", "Fix and tag", "files", "Fix the issue", ["shift+KeyF"]),
	define("fileTags", "Fix and tag", "files", "Jump to the metadata panel", ["shift+KeyL"]),
	define("fileHelp", "Fix and tag", "files", "Show the file browser's shortcuts", ["F1"]),
];

const BY_ID = new Map(SHORTCUTS.map((s) => [s.id, s]));

export function shortcutDef(id: ShortcutId): ShortcutDef {
	const def = BY_ID.get(id);
	if (!def) {
		throw new Error(`Unknown shortcut: ${id}`);
	}
	return def;
}

const isShortcutId = (value: string): value is ShortcutId => BY_ID.has(value as ShortcutId);

/** The keys chosen on this computer, by action; an action left out keeps its defaults. */
export type Overrides = Readonly<Partial<Record<ShortcutId, readonly Chord[]>>>;

/** The keys every action has now: its own choice, else its defaults. */
export type Bindings = ReadonlyMap<ShortcutId, readonly Chord[]>;

export function resolveBindings(overrides: Overrides): Bindings {
	return new Map(SHORTCUTS.map((s) => [s.id, overrides[s.id] ?? s.defaults]));
}

const storedSchema = z.record(z.string(), z.array(z.string()));

/**
 * Overrides read back from storage. Anything unreadable is dropped rather than failing: an
 * action or key this version does not know (from a newer or older one) loses only its own entry.
 */
export function parseOverrides(json: string | null): Overrides {
	if (json === null) {
		return {};
	}
	let raw: unknown;
	try {
		raw = JSON.parse(json);
	} catch {
		return {};
	}
	const parsed = storedSchema.safeParse(raw);
	if (!parsed.success) {
		return {};
	}
	const out: Partial<Record<ShortcutId, readonly Chord[]>> = {};
	for (const [id, chords] of Object.entries(parsed.data)) {
		if (!isShortcutId(id)) {
			continue;
		}
		const valid = chords.map(parseChord);
		if (valid.every((chord): chord is Chord => chord !== null)) {
			out[id] = [...new Set(valid)];
		}
	}
	return out;
}

/**
 * Which action a key press means here, and whether its fine modifier was held for a finer step.
 * A key bound as it was pressed wins over a finer step of another action's key: ⇧← is "Beat 1 a
 * beat earlier", not "Move the grid" with ⇧.
 */
export function actionFor(
	bindings: Bindings,
	press: KeyPress,
	scope: ShortcutScope,
): { id: ShortcutId; fine: boolean } | null {
	const here = SHORTCUTS.filter((def) => def.scope === scope);
	const has = (def: ShortcutDef, chord: Chord | null) =>
		chord !== null && (bindings.get(def.id) ?? []).includes(chord);
	const exact = chordOf(press);
	const bound = here.find((def) => has(def, exact));
	if (bound) {
		return { id: bound.id, fine: false };
	}
	const fine = here.find(
		(def) => def.fineWith !== undefined && has(def, finerStep(press, def.fineWith)),
	);
	return fine ? { id: fine.id, fine: true } : null;
}

/** The chord a press is a finer step of, when it holds `modifier`; else null. */
function finerStep(press: KeyPress, modifier: Modifier): Chord | null {
	const held = { mod: press.metaKey || press.ctrlKey, alt: press.altKey, shift: press.shiftKey };
	return held[modifier] ? chordOf(press, { ignore: modifier }) : null;
}

/** Whether a chord holds ⌘ (Ctrl on Windows). */
export function hasMod(chord: Chord): boolean {
	return chord.split("+").includes("mod");
}

/**
 * Whether two actions can hear the same chord: a player key is heard everywhere, before a file
 * browser or song list; app and deck keys listen together everywhere; a focused file browser or
 * song list comes first for its other keys, where only the app's `anywhere` ⌘ keys also fire. Only
 * one of them can have focus at a time. The performance page comes before the player too, which is
 * quiet there.
 */
function overlap(a: ShortcutDef, b: ShortcutDef, chord: Chord): boolean {
	const performing = a.scope === "perform" || b.scope === "perform";
	if (a.scope === b.scope || (!performing && (isPlayerKey(a) || isPlayerKey(b)))) {
		return true;
	}
	const aFocused = FOCUSED_SCOPES.has(a.scope);
	const bFocused = FOCUSED_SCOPES.has(b.scope);
	if (aFocused && bFocused) {
		return false;
	}
	if (aFocused || bFocused) {
		const other = aFocused ? b : a;
		return other.scope === "app" && other.anywhere === true && hasMod(chord);
	}
	return true;
}

/** The other actions a chord is already bound to, where both could hear it. */
export function conflictsWith(bindings: Bindings, id: ShortcutId, chord: Chord): ShortcutId[] {
	const def = shortcutDef(id);
	return SHORTCUTS.filter(
		(s) => s.id !== id && overlap(def, s, chord) && (bindings.get(s.id) ?? []).includes(chord),
	).map((s) => s.id);
}

/** Keys the system keeps for itself; binding one needs a second thought. */
const RESERVED: ReadonlyMap<Chord, string> = new Map(
	(
		[
			["mod+KeyQ", "Quit"],
			["mod+KeyW", "Close the window"],
			["mod+KeyH", "Hide the app"],
			["mod+KeyM", "Minimise"],
			["Tab", "Moving between controls"],
			["shift+Tab", "Moving between controls"],
		] as const
	).map(([chord, what]) => [c(chord), what]),
);

/**
 * Text editing keys: taken from fields and the rest of the app by an app or grid shortcut, which
 * listens everywhere. In the file browser and song lists they mean the same thing for files and
 * songs, so they are fine there.
 */
const TEXT_EDITING: ReadonlyMap<Chord, string> = new Map(
	(
		[
			["mod+KeyC", "Copy"],
			["mod+KeyX", "Cut"],
			["mod+KeyV", "Paste"],
			["mod+KeyA", "Select all"],
		] as const
	).map(([chord, what]) => [c(chord), what]),
);

/**
 * What the system already does with a chord, or null when nothing. `everywhere`: the key would
 * listen across the whole app (not only in a focused file browser or list), so text editing keys
 * count too.
 */
export function reservedChord(
	chord: Chord,
	{ everywhere }: { everywhere: boolean },
): string | null {
	return RESERVED.get(chord) ?? (everywhere ? TEXT_EDITING.get(chord) : undefined) ?? null;
}

/** The performance page's own keys for its song list (`browseKey`), which nothing else there gets. */
const PERFORM_BROWSING: ReadonlySet<Chord> = new Set(
	[
		"Digit1",
		"Digit2",
		"ArrowUp",
		"ArrowDown",
		"ArrowLeft",
		"ArrowRight",
		"PageUp",
		"PageDown",
		"Enter",
	].map(c),
);

/** What the system already does with a chord where `id` would listen, or null when nothing. */
export function reservedFor(chord: Chord, id: ShortcutId): string | null {
	if (shortcutDef(id).scope === "perform" && PERFORM_BROWSING.has(chord)) {
		return "Browsing and loading songs";
	}
	return reservedChord(chord, { everywhere: !FOCUSED_SCOPES.has(shortcutDef(id).scope) });
}

/**
 * Binds `chord` to `id` in place of `replacing` (or as an extra key when null), taking it from
 * any action that had it, so one key never means two things.
 */
export function assign(
	overrides: Overrides,
	id: ShortcutId,
	chord: Chord,
	replacing: Chord | null,
): Overrides {
	const bindings = resolveBindings(overrides);
	const next: Partial<Record<ShortcutId, readonly Chord[]>> = { ...overrides };
	for (const other of conflictsWith(bindings, id, chord)) {
		next[other] = (bindings.get(other) ?? []).filter((k) => k !== chord);
	}
	const own = bindings.get(id) ?? [];
	const kept = replacing === null ? own : own.map((k) => (k === replacing ? chord : k));
	next[id] = [...new Set(replacing === null ? [...kept, chord] : kept)];
	return next;
}

/** Takes one key off an action. */
export function unbind(overrides: Overrides, id: ShortcutId, chord: Chord): Overrides {
	const own = resolveBindings(overrides).get(id) ?? [];
	return { ...overrides, [id]: own.filter((k) => k !== chord) };
}

/** Puts one action back to its keys out of the box. */
export function resetOne(overrides: Overrides, id: ShortcutId): Overrides {
	const { [id]: _dropped, ...rest } = overrides;
	return rest;
}

/** Whether an action's keys differ from its defaults. */
export function isCustom(bindings: Bindings, id: ShortcutId): boolean {
	const now = bindings.get(id) ?? [];
	const defaults = shortcutDef(id).defaults;
	return now.length !== defaults.length || now.some((k, i) => k !== defaults[i]);
}

/**
 * What a clash means, and what "Use anyway" will do about it: `reserved` is the system's use of
 * the key, `others` the names of what will lose it.
 */
export function clashText(reserved: string | null, others: readonly string[]): string | null {
	const names = others.join(" and ");
	if (reserved && names) {
		return `This is ${reserved.toLowerCase()} in the app or system, and ${names}, which will lose it.`;
	}
	if (reserved) {
		return `This is ${reserved.toLowerCase()} in the app or system; this shortcut would take it over.`;
	}
	return names ? `Already ${names}, which will lose it.` : null;
}

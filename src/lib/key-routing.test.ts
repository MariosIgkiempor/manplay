import { describe, expect, it } from "vitest";
import {
	type Layer,
	type Pane,
	type PressFacts,
	pressesForIt,
	type Reach,
	routeKey,
	usesKeyItself,
} from "#/lib/key-routing.ts";
import { reachAllows } from "#/lib/keys.ts";
import {
	actionFor,
	isPlayerKey,
	type KeyPress,
	resolveBindings,
	type ShortcutScope,
	shortcutDef,
} from "#/lib/shortcuts.ts";

const bindings = resolveBindings({});

/** A key press by its physical key, and the `key` the browser gives it. */
interface Press {
	code: string;
	key: string;
	shift?: boolean;
	mod?: boolean;
}

const KEYS: Record<string, Press> = {
	U: { code: "KeyU", key: "u" },
	J: { code: "KeyJ", key: "j" },
	K: { code: "KeyK", key: "k" },
	X: { code: "KeyX", key: "x" },
	N: { code: "KeyN", key: "n" },
	E: { code: "KeyE", key: "e" },
	Space: { code: "Space", key: " " },
	Enter: { code: "Enter", key: "Enter" },
	Escape: { code: "Escape", key: "Escape" },
	ArrowUp: { code: "ArrowUp", key: "ArrowUp" },
	"]": { code: "BracketRight", key: "]" },
	"/": { code: "Slash", key: "/" },
	"⌘K": { code: "KeyK", key: "k", mod: true },
	"⌘Z": { code: "KeyZ", key: "z", mod: true },
	"⌘S": { code: "KeyS", key: "s", mod: true },
	"⌘←": { code: "ArrowLeft", key: "ArrowLeft", mod: true },
};

const keyPress = (p: Press): KeyPress => ({
	code: p.code,
	shiftKey: p.shift ?? false,
	altKey: false,
	metaKey: p.mod ?? false,
	ctrlKey: false,
});

/** A tag's own key in these tests (`use-tag-keys.ts`): U for "Techno". */
const isTagKey = (p: Press) => p.code === "KeyU" && !p.mod;

/** Something that takes keys, as the app's parts do. */
interface Taker {
	name: string;
	layer: Layer;
	pane: Pane | null;
	takes: (p: Press, reach: Reach) => boolean;
}

/** Takes the keys of `scope`'s shortcuts that `reach` allows. */
const shortcuts =
	(scope: ShortcutScope) =>
	(p: Press, reach: Reach): boolean => {
		const found = actionFor(bindings, keyPress(p), scope);
		return found !== null && reachAllows(reach, shortcutDef(found.id), p.mod ?? false);
	};

const songList = (pane: Pane, cursor = true): Taker => ({
	name: `${pane} song list`,
	layer: cursor ? "list" : "entry",
	pane,
	takes: (p, reach) => shortcuts("list")(p, reach) || (reach === "all" && isTagKey(p)),
});
const songPanel: Taker = {
	name: "song in the side panel",
	layer: "pane",
	pane: "panel",
	takes: (p, reach) => reach === "all" && isTagKey(p),
};
const app: Taker = {
	name: "app",
	layer: "app",
	pane: null,
	takes: (p, reach) => {
		const found = actionFor(bindings, keyPress(p), "app");
		return found !== null && !isPlayerKey(shortcutDef(found.id)) && shortcuts("app")(p, reach);
	},
};
const player: Taker = {
	name: "player",
	layer: "player",
	pane: null,
	takes: (p, reach) => {
		const found = actionFor(bindings, keyPress(p), "app");
		return found !== null && isPlayerKey(shortcutDef(found.id)) && shortcuts("app")(p, reach);
	},
};
const playingSong: Taker = {
	name: "playing song",
	layer: "app",
	pane: null,
	takes: (p, reach) => reach === "all" && isTagKey(p),
};
const deck: Taker = { name: "grid editor", layer: "player", pane: null, takes: shortcuts("deck") };
const question: Taker = {
	name: "question",
	layer: "modal",
	pane: null,
	takes: (p) => p.key === "Escape",
};
const card: Taker = {
	name: "detail card",
	layer: "overlay",
	pane: null,
	takes: (p) => p.key === "Escape",
};

/** Who acts on the key press, offered in `routeKey`'s order, or how it leaves, or "nobody". */
function whoTakes(takers: readonly Taker[], name: string, facts: Partial<PressFacts> = {}): string {
	const p = KEYS[name];
	if (!p) {
		throw new Error(`No key ${name}`);
	}
	const slots = takers.map((t, i) => ({ id: i, layer: t.layer, pane: t.pane }));
	const route = routeKey(slots, {
		key: p.key,
		chord: p.mod ?? false,
		active: "main",
		typing: false,
		native: false,
		...facts,
	});
	for (const turn of route.turns) {
		const taker = takers[turn.id];
		if (taker?.takes(p, turn.reach)) {
			return taker.name;
		}
	}
	return route.leave ? `leaves the ${route.leave}` : "nobody";
}

/** The app as it stands with a song list on the page and the side panel showing a song. */
const library: Taker[] = [app, player, playingSong, songList("main"), songPanel];

describe("who gets a key", () => {
	describe("with the side panel active (a click or focus there)", () => {
		const panel = { active: "panel" } as const;
		it.each([
			["U", "song in the side panel"],
			["J", "main song list"],
			["K", "main song list"],
			["ArrowUp", "main song list"],
			["Space", "player"],
			["E", "player"],
			["N", "app"],
			["]", "app"],
			["X", "nobody"],
			["Escape", "leaves the panel"],
		])("%s goes to the %s", (key, taker) => {
			expect(whoTakes(library, key, panel)).toBe(taker);
		});
		it("a tag key goes to the playing song when the panel shows no song: the page's list only moves", () => {
			expect(whoTakes([app, playingSong, songList("main")], "U", panel)).toBe("playing song");
		});
	});

	describe("with the page active", () => {
		it.each([
			["U", "main song list"],
			["J", "main song list"],
			["Space", "player"],
			["X", "main song list"],
			["Enter", "main song list"],
			["E", "player"],
			["]", "app"],
		])("%s goes to the %s", (key, taker) => {
			expect(whoTakes(library, key)).toBe(taker);
		});
		it("a list with no cursor yet leaves the app its keys and takes the moves after", () => {
			const fresh = [app, player, playingSong, songList("main", false)];
			expect(whoTakes(fresh, "Space")).toBe("player");
			expect(whoTakes(fresh, "U")).toBe("playing song");
			expect(whoTakes(fresh, "J")).toBe("main song list");
		});
	});

	describe("the player's keys", () => {
		/** Takes U, which every pane and list here would take too. */
		const greedy: Taker = { name: "player", layer: "player", pane: null, takes: isTagKey };
		const everyone = [app, playingSong, songList("main"), songList("panel"), songPanel, greedy];
		it.each<Pane>([
			"main",
			"panel",
			"player",
		])("come before the panes and lists with the %s pane active", (active) => {
			expect(whoTakes(everyone, "U", { active })).toBe("player");
		});
		it("come after an open question, menu or picker, and after overlays", () => {
			expect(whoTakes([...everyone, question], "U")).toBe("nobody");
			const onEscape: Taker = { ...greedy, takes: (p) => p.key === "Escape" };
			expect(whoTakes([onEscape, card], "Escape")).toBe("detail card");
		});
		it("are not heard while typing, even with ⌘", () => {
			const typing = { typing: true, field: { pane: "main" as const, multiline: false } };
			expect(whoTakes(everyone, "U", typing)).toBe("nobody");
			expect(whoTakes(library, "Space", typing)).toBe("nobody");
			expect(whoTakes(library, "⌘←", typing)).toBe("nobody");
			expect(whoTakes(library, "⌘←")).toBe("player");
		});
	});

	describe("with the grid editor shown", () => {
		it("its keys come before the page's list and the active pane's, whichever is active", () => {
			const editor: Taker = { ...deck, takes: (p, reach) => isTagKey(p) && reach === "all" };
			const takers = [...library, songList("panel"), editor];
			for (const active of ["main", "panel", "player"] as const) {
				expect(whoTakes(takers, "U", { active })).toBe("grid editor");
			}
		});
		it("the keys it does not take go on as before", () => {
			const takers = [...library, deck];
			expect(whoTakes(takers, "J")).toBe("main song list");
			expect(whoTakes(takers, "J", { active: "player" })).toBe("main song list");
			expect(whoTakes(takers, "Space", { active: "player" })).toBe("player");
		});
	});

	describe("while typing in a field", () => {
		const typing = { typing: true, field: { pane: "panel" as const, multiline: false } };
		it.each([
			["U", "nobody"],
			["J", "nobody"],
			["Space", "nobody"],
			["/", "nobody"],
			["⌘K", "app"],
			["⌘S", "app"],
			["⌘Z", "nobody"],
		])("%s goes to %s but the field", (key, taker) => {
			expect(whoTakes(library, key, { active: "panel", ...typing })).toBe(taker);
		});
		it("Enter or Escape that the field left alone leave a field in the side panel", () => {
			expect(whoTakes(library, "Enter", { active: "panel", ...typing })).toBe("leaves the field");
			expect(whoTakes(library, "Escape", { active: "panel", ...typing })).toBe("leaves the field");
		});
		it("Enter stays in a text area, and in a field on the page", () => {
			const area = { typing: true, field: { pane: "panel" as const, multiline: true } };
			expect(whoTakes(library, "Enter", { active: "panel", ...area })).toBe("nobody");
			const page = { typing: true, field: { pane: "main" as const, multiline: false } };
			expect(whoTakes(library, "Enter", page)).toBe("nobody");
		});
		it("a detail card does not close on Escape from a field in it", () => {
			expect(whoTakes([...library, card], "Escape", { active: "panel", ...typing })).toBe(
				"leaves the field",
			);
		});
	});

	describe("with a question, menu or picker open", () => {
		const takers = [...library, card, question];
		it("it hears every key, and nothing under it hears one", () => {
			expect(whoTakes(takers, "Escape")).toBe("question");
			expect(whoTakes(takers, "U")).toBe("nobody");
			expect(whoTakes(takers, "Space")).toBe("nobody");
			expect(whoTakes(takers, "⌘K")).toBe("nobody");
			expect(whoTakes(takers, "Escape", { typing: true })).toBe("question");
		});
		it("a detail card under it closes on Escape once it is gone", () => {
			expect(whoTakes([...library, card], "Escape")).toBe("detail card");
		});
	});

	it("a focused control keeps the keys it uses, and leaves the rest", () => {
		expect(whoTakes(library, "Enter", { native: true })).toBe("nobody");
		expect(whoTakes(library, "U", { active: "panel", native: false })).toBe(
			"song in the side panel",
		);
	});

	it.each([
		"button",
		"link",
		"checkbox",
		"switch",
		"radio",
		"tab",
	])("Space with a %s focused is play/pause", (role) => {
		const native = usesKeyItself(role, " ", false);
		expect(native).toBe(false);
		expect(whoTakes(library, "Space", { native })).toBe("player");
	});
});

describe("usesKeyItself", () => {
	it.each<[string | null, string, boolean, boolean]>([
		["button", " ", false, false],
		["button", "Enter", false, true],
		["button", "u", false, false],
		["button", "Enter", true, false],
		["link", "Enter", false, true],
		["slider", "ArrowLeft", false, true],
		["slider", " ", false, false],
		["separator", "ArrowUp", false, false],
		["tab", "ArrowRight", false, true],
		["tab", "End", false, true],
		["tab", "ArrowDown", false, false],
		["tab", "ArrowUp", false, false],
		["tab", " ", false, false],
		["radio", "ArrowDown", false, true],
		["radio", " ", false, false],
		["checkbox", " ", false, false],
		["option", " ", false, false],
		[null, " ", false, false],
	])("a %s with %j (chord %s): %s", (role, key, chord, expected) => {
		expect(usesKeyItself(role, key, chord)).toBe(expected);
	});
});

describe("pressesForIt", () => {
	it.each<[string | null, string, boolean, boolean]>([
		["checkbox", "Enter", false, true],
		["switch", "Enter", false, true],
		["switch", "Enter", true, false],
		["checkbox", " ", false, false],
		["button", "Enter", false, false],
		[null, "Enter", false, false],
	])("Enter on a %s with %j (chord %s): %s", (role, key, chord, expected) => {
		expect(pressesForIt(role, key, chord)).toBe(expected);
	});
});

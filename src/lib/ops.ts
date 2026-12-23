/**
 * What can happen to a song, a file, a tag or a value, said the same way on every page: its sign,
 * its colour and its word. A page with words of its own ("Send", "Taken out") keeps them beside
 * the op's sign and colour.
 */
export type Op =
	| "add"
	| "remove"
	| "change"
	| "move"
	| "upload"
	| "download"
	| "replace"
	| "keep"
	| "skip"
	| "wait"
	| "fail";

/** The colours an op can wear: done and arriving, lost, needing a look, moved, nothing done. */
type Tone = "good" | "bad" | "warn" | "move" | "quiet";

/**
 * `text` for a sign or a word, `soft` for a pill or token, `row` to tint a whole row, `band` for
 * a heading that stays in view over the well while rows scroll under it (opaque).
 */
const TONES: Record<Tone, { text: string; soft: string; row: string; band: string }> = {
	good: {
		text: "text-success",
		soft: "bg-success/15 text-success",
		row: "bg-success/10",
		band: "bg-[color-mix(in_oklab,var(--success)_12%,var(--well))]",
	},
	bad: {
		text: "text-destructive",
		soft: "bg-destructive/15 text-destructive",
		row: "bg-destructive/10",
		band: "bg-[color-mix(in_oklab,var(--destructive)_12%,var(--well))]",
	},
	warn: {
		text: "text-warning",
		soft: "bg-warning/15 text-warning",
		row: "bg-warning/10",
		band: "bg-[color-mix(in_oklab,var(--warning)_12%,var(--well))]",
	},
	move: {
		text: "text-move",
		soft: "bg-move/15 text-move",
		row: "bg-move/10",
		band: "bg-[color-mix(in_oklab,var(--move)_12%,var(--well))]",
	},
	quiet: {
		text: "text-muted-foreground",
		soft: "bg-muted text-muted-foreground",
		row: "",
		band: "bg-well",
	},
};

export interface OpLook {
	/** One character, for a mark before a line or a count (`+14`). */
	sign: string;
	/** What it did, capitalised: "Added". */
	word: string;
	text: string;
	soft: string;
	row: string;
	band: string;
}

function op(sign: string, tone: Tone, word: string): OpLook {
	return { sign, word, ...TONES[tone] };
}

export const OPS: Record<Op, OpLook> = {
	add: op("+", "good", "Added"),
	remove: op("−", "bad", "Removed"),
	change: op("~", "warn", "Changed"),
	move: op("→", "move", "Moved"),
	upload: op("↑", "good", "Uploaded"),
	download: op("↓", "good", "Downloaded"),
	replace: op("⇄", "good", "Replaced"),
	keep: op("✓", "good", "Kept"),
	skip: op("·", "quiet", "Skipped"),
	wait: op("?", "warn", "Waits"),
	fail: op("!", "bad", "Failed"),
};

/** Every op, in the order counts of several are read: what came, what went, what is left. */
export const OP_ORDER: readonly Op[] = [
	"add",
	"upload",
	"download",
	"replace",
	"change",
	"move",
	"keep",
	"remove",
	"wait",
	"fail",
	"skip",
];

/** How many things one op was done to. */
export interface OpCount {
	op: Op;
	n: number;
}

/** `counts` with one entry for each op, in `OP_ORDER`, leaving out ops with nothing. */
export function sumOps(counts: readonly OpCount[]): OpCount[] {
	return OP_ORDER.map((kind) => ({
		op: kind,
		n: counts.reduce((sum, count) => (count.op === kind ? sum + count.n : sum), 0),
	})).filter((count) => count.n > 0);
}

/** How many of `items` are each op, in `OP_ORDER`, leaving out ops none of them are. */
export function countOps(items: readonly { op: Op }[]): OpCount[] {
	return sumOps(items.map((item) => ({ op: item.op, n: 1 })));
}

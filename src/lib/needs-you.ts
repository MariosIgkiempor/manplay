import type { Handling, NeedsYouReason, TargetPlan, TargetScan } from "#/lib/api.ts";

/** How the app words each reason a change on the Remote Library waits for someone. */
interface ReasonWords {
	/** What waits, after its count: "songs". */
	what: [one: string, many: string];
	/** What is the matter with it. */
	matter: string;
	/** What the person can do. */
	advice: string;
}

const SONG: ReasonWords["what"] = ["song", "songs"];

/** In the order they are listed: what could lose work first, clutter last. */
export const NEEDS_YOU_WORDS: Record<NeedsYouReason, ReasonWords> = {
	emptied: {
		what: SONG,
		matter: "gone from the Remote Library",
		advice: "Nothing synced before is there. Check it is the right disk, then send them again.",
	},
	changedOnBoth: {
		what: SONG,
		matter: "changed on both sides",
		advice: "Choose which copy stays.",
	},
	sameTagChanged: {
		what: SONG,
		matter: "with the same tag changed on both sides",
		advice: "Choose which value stays.",
	},
	noEarlierSync: {
		what: SONG,
		matter: "different there, and it is not known which is newer",
		advice: "Yours replaces theirs if you include it.",
	},
	otherPlace: {
		what: SONG,
		matter: "in another folder here than in the shared library",
		advice: "Include it to use your folder for everyone.",
	},
	duplicate: {
		what: ["extra copy", "extra copies"],
		matter: "of what you already have",
		advice: "Remove it, or leave it.",
	},
	removedFromLibrary: {
		what: SONG,
		matter: "removed from the library",
		advice: "Remove the file too, or leave it.",
	},
	bringIn: {
		what: SONG,
		matter: "nobody has in their library",
		advice: "Bring into your library, or leave there.",
	},
	systemFile: {
		what: ["macOS ._ file", "macOS ._ files"],
		matter: "left behind",
		advice: "Safe to remove.",
	},
};

const REASONS = Object.keys(NEEDS_YOU_WORDS) as NeedsYouReason[];

export interface ReasonCount {
	reason: NeedsYouReason;
	files: number;
}

/** A read of the Remote Library, split by who carries it out. */
export interface SplitRead {
	/** The read with only what waits for a person. */
	needsYou: TargetScan;
	reasons: ReasonCount[];
	/** How many changes the app carries out on its own. */
	onTheirOwn: number;
}

const waits = (handling: Handling | null) => handling?.how === "needsYou";

/**
 * Splits a read of the Remote Library into what waits for a person and what syncs on its own.
 * `null` when there is nothing to split, and for any other destination: there, nothing happens
 * without Sync.
 */
export function splitRead(scan: TargetScan): SplitRead | null {
	const { actions } = scan.plan;
	if (![...actions, ...scan.pull.missing].some((file) => file.handling !== null)) {
		return null;
	}
	const files = new Map<NeedsYouReason, number>();
	for (const { handling } of actions) {
		if (handling?.how === "needsYou") {
			files.set(handling.why, (files.get(handling.why) ?? 0) + 1);
		}
	}
	return {
		needsYou: {
			...scan,
			plan: { ...scan.plan, actions: actions.filter((a) => waits(a.handling)) },
			pull: { ...scan.pull, missing: scan.pull.missing.filter((f) => waits(f.handling)) },
		},
		reasons: REASONS.flatMap((reason) => {
			const count = files.get(reason);
			return count === undefined ? [] : [{ reason, files: count }];
		}),
		onTheirOwn: actions.filter((a) => a.handling?.how === "automatic").length,
	};
}

/** What becomes of the changes nobody has to decide, in a sentence; `null` when there are none. */
export function restText(onTheirOwn: number, paused: boolean): string | null {
	if (onTheirOwn === 0) {
		return null;
	}
	const one = onTheirOwn === 1;
	const changes = `${onTheirOwn.toLocaleString()} ${one ? "change" : "changes"}`;
	return paused
		? `${changes} ${one ? "waits" : "wait"} because syncing is paused on this device.`
		: `${changes} ${one ? "syncs on its" : "sync on their"} own.`;
}

/** The songs a plan sends to a destination that does not have them, and their size. */
export interface Uploads {
	songs: number;
	bytes: number;
}

export function uploadsOf(plan: Pick<TargetPlan, "actions">): Uploads {
	const uploads = plan.actions.filter((a) => a.kind === "upload");
	return { songs: uploads.length, bytes: uploads.reduce((sum, a) => sum + a.size, 0) };
}

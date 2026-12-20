import type { Aside, RestoreCounts, RestoreState, RestoreStep } from "#/lib/api.ts";
import { foldText } from "#/lib/compare-text.ts";
import { dayLabel, timeInDay } from "#/lib/format.ts";
import { TRASH } from "#/lib/platform.ts";

/** How a whole restore is going, in words. */
export interface RestoreStanding {
	tone: "busy" | "ok" | "warning";
	/** A few words, for a row or the status bar. */
	title: string;
	/** What it means, or what went wrong. */
	detail: string;
}

const songs = (n: number) => `${n.toLocaleString()} ${n === 1 ? "song" : "songs"}`;

/** What could not be done, for each step a restore can stop at. */
const STOPPED_AT: Record<RestoreStep, string> = {
	savingLibrary: "Your library could not be saved first",
	databaseCopy: "The copy of your library could not be used",
	listing: "The Backup could not be read",
	songs: "The songs stopped coming",
	swap: "The restored library could not be put in place",
};

function sentence(message: string): string {
	const text = message.charAt(0).toUpperCase() + message.slice(1);
	return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** How a restore is going; `null` while there is none. */
export function restoreStanding(state: RestoreState): RestoreStanding | null {
	switch (state.kind) {
		case "none":
			return null;
		case "listing":
			return {
				tone: "busy",
				title: "Reading the Backup…",
				detail: "Your library is saved first, and stays as it is until you restart.",
			};
		case "downloading": {
			const resumed =
				state.resumed > 0 ? `Going on from ${songs(state.resumed)} that came before. ` : "";
			return {
				tone: "busy",
				title: `${state.done.toLocaleString()} of ${songs(state.total)}`,
				detail: `${resumed}You can quit: it goes on from here the next time.`,
			};
		}
		case "waitingForRestart":
			return {
				tone: "ok",
				title: "Restart to finish",
				detail: "Your playlists, tags and cues change when dubpl8 starts again.",
			};
		case "failed":
			return {
				tone: "warning",
				title: STOPPED_AT[state.at],
				detail: [
					sentence(state.error),
					state.triesAgain ? "Tried again every minute." : "Your library is as it was.",
				].join(" "),
			};
	}
}

/** Whether a restore's songs have taken their places: they do at the restart. */
export type RestorePlacing = "atRestart" | "done";

/**
 * What a restore did to the library folder, one phrase each. The files it replaces go to the
 * Trash only when the songs take their places, so before that it says what will happen.
 */
export function countsParts(counts: RestoreCounts, placing: RestorePlacing): string[] {
	const parts: [number, string][] = [
		[counts.downloaded, "downloaded"],
		[counts.alreadyHere, "here already"],
		[counts.failed, "did not come"],
		[counts.missing, "not on the Backup"],
	];
	const said = parts.filter(([n]) => n > 0).map(([n, what]) => `${n.toLocaleString()} ${what}`);
	if (counts.replaced > 0) {
		const files = counts.replaced === 1 ? "other file" : "other files";
		const fate = placing === "done" ? `moved to the ${TRASH}` : `go to the ${TRASH} at the restart`;
		said.push(`${counts.replaced.toLocaleString()} ${files} ${fate}`);
	}
	return said;
}

/** When a copy was made, in local time: "Yesterday, 11:20". */
export function copyLabel(at: number, nowMs: number = Date.now()): string {
	return `${dayLabel(at, nowMs)}, ${timeInDay(at, nowMs)}`;
}

/** A song set aside, named by its file, with the folders it was in. */
export function asideName(aside: Pick<Aside, "path">): { file: string; folder: string } {
	return { file: aside.path.at(-1) ?? "", folder: aside.path.slice(0, -1).join(" / ") };
}

/** The songs set aside whose place holds every word of `query`, whatever its case or accents. */
export function findAside(aside: readonly Aside[], query: string): Aside[] {
	const words = foldText(query).split(/\s+/).filter(Boolean);
	return aside.filter((song) => {
		const place = foldText(song.path.join("/"));
		return words.every((word) => place.includes(word));
	});
}

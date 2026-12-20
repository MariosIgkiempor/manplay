import type {
	PlaylistFoldersSummary,
	RekordboxFormats,
	UsbExportProgress,
	UsbExportReport,
	UsbOutputs,
} from "#/lib/api.ts";
import { plural } from "#/lib/export-selection.ts";
import { formatBytes } from "#/lib/format.ts";
import { isLinux } from "#/lib/platform.ts";

/** A format the export can switch on, by its switch in `UsbOutputs`. */
export type UsbOutput = Exclude<keyof UsbOutputs, "rekordboxFormats">;

/** One format an export can write onto the drive. */
export interface UsbOutputOption {
	key: UsbOutput;
	/** The software that reads it, whose mark stands for it; none for plain folders. */
	brand: "rekordbox" | "serato" | "virtualdj" | "gemini" | null;
	name: string;
	/** A limit its name does not tell. */
	hint?: string;
}

/** rekordbox's two libraries, as the export's options name them. */
export const REKORDBOX_FORMATS: readonly {
	key: keyof RekordboxFormats;
	title: string;
	players: string;
}[] = [
	{ key: "deviceLibrary", title: "Device Library", players: "CDJ-3000 and older players" },
	{
		key: "oneLibrary",
		title: "OneLibrary",
		players: "CDJ-3000X, Opus Quad, XDJ-AZ and Omnis Duo",
	},
];

/** The kind of computer VirtualDJ runs on. Linux, where it does not run, asks which one a
 * drive's library is for, because VirtualDJ names songs by their path on its own computer. */
export type VirtualDjComputer = "mac" | "windows";

/** The display preference holding the choice; the export reads it under the same name. */
export const VIRTUALDJ_COMPUTER_SETTING = "virtualDjComputer";

export const VIRTUALDJ_COMPUTERS: readonly {
	value: VirtualDjComputer;
	label: string;
	note: string;
}[] = [
	{
		value: "mac",
		label: "Mac",
		note: "Export again if the drive is renamed.",
	},
	{
		value: "windows",
		label: "Windows PC",
		note: "VirtualDJ finds the songs only when Windows names the drive E:.",
	},
];

/** A stored choice of computer, or null when it is not one. */
export function parseVirtualDjComputer(raw: unknown): VirtualDjComputer | null {
	return VIRTUALDJ_COMPUTERS.find((c) => c.value === raw)?.value ?? null;
}

export const USB_OUTPUTS: readonly UsbOutputOption[] = [
	{ key: "rekordbox", brand: "rekordbox", name: "rekordbox" },
	{ key: "serato", brand: "serato", name: "Serato" },
	{
		key: "virtualDj",
		brand: "virtualdj",
		name: "VirtualDJ",
		...(!isLinux && { hint: "Export again after moving the drive between a Mac and a PC" }),
	},
	{ key: "gemini", brand: "gemini", name: "Gemini", hint: "Its players load MP3 and WAV only" },
	{ key: "playlistFolders", brand: null, name: "Folders" },
];

/** What an export does, in order, given the formats it was asked to write; `streaming` when this
 * device streams songs from a shared library, whose chosen ones come down first. */
export function exportSteps(
	outputs: UsbOutputs,
	streaming = false,
): [UsbExportProgress["phase"], string][] {
	const libraries = [
		outputs.serato && "Serato crates",
		outputs.virtualDj && "the VirtualDJ library",
		outputs.gemini && "the Gemini library",
	].filter((name): name is string => Boolean(name));
	const steps: [UsbExportProgress["phase"], string][] = [];
	if (streaming) {
		steps.push(["downloading", "Download streamed songs"]);
	}
	steps.push(["copying", "Copy songs"]);
	// Only rekordbox's players and the Gemini library read beat grids from the drive.
	if (outputs.rekordbox || outputs.gemini) {
		steps.push(["analyzing", "Beat grids and waveforms"]);
	}
	steps.push([
		"writing",
		outputs.rekordbox ? "Write the rekordbox library" : "Save the drive's song list",
	]);
	if (outputs.playlistFolders) {
		steps.push(["folders", "Fill the playlist folders"]);
	}
	if (libraries.length > 0) {
		steps.push(["libraries", `Write ${listed(libraries)}`]);
	}
	return steps;
}

/** Names joined as a sentence lists them: `a`, `a and b`, `a, b and c`. */
function listed(names: string[]): string {
	return names.length < 3
		? names.join(" and ")
		: `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** A line of the finished export's summary. */
export interface OutputResult {
	label: string;
	text: string;
}

function foldersLine(f: PlaylistFoldersSummary): string {
	if (f.copies === 0) {
		return `${plural(f.songs, "song")} in Playlists`;
	}
	const copied = f.bytesCopied > 0 ? ` (${formatBytes(f.bytesCopied)} copied)` : "";
	return `${plural(f.songs, "song")} in Playlists, ${plural(f.copies, "copy", "copies")} for songs in several playlists${copied}`;
}

/** Which players can read the rekordbox libraries the export wrote. */
function rekordboxReach(report: UsbExportReport): string {
	if (report.deviceLibrary && report.oneLibrary) {
		return "Every Pioneer and AlphaTheta player";
	}
	const written = REKORDBOX_FORMATS.find((f) => report[f.key]);
	return written ? `${written.players} only` : "No player: the OneLibrary could not be written";
}

/** What each format wrote, for the summary. */
export function outputResults(report: UsbExportReport): OutputResult[] {
	const out: OutputResult[] = [];
	if (report.rekordbox) {
		out.push({
			label: "rekordbox",
			text: rekordboxReach(report),
		});
	}
	if (report.seratoCrates !== null) {
		const removed =
			report.seratoCratesRemoved > 0
				? `, ${plural(report.seratoCratesRemoved, "crate")} removed`
				: "";
		out.push({ label: "Serato", text: `${plural(report.seratoCrates, "crate")}${removed}` });
	}
	if (report.virtualDjLists !== null) {
		const removed =
			report.virtualDjListsRemoved > 0
				? `, ${plural(report.virtualDjListsRemoved, "list")} removed`
				: "";
		out.push({ label: "VirtualDJ", text: `${plural(report.virtualDjLists, "list")}${removed}` });
	}
	if (report.gemini) {
		const g = report.gemini;
		out.push({
			label: "Gemini",
			text: `${plural(g.tracks, "song")}, ${plural(g.playlists, "playlist")}, ${plural(g.waveforms, "waveform")}`,
		});
	}
	if (report.playlistFolders) {
		out.push({ label: "Folders", text: foldersLine(report.playlistFolders) });
	}
	return out;
}

/** What a format had to leave out because of a limit of its players or of the drive. */
function leftOut(report: UsbExportReport): string[] {
	const g = report.gemini;
	const tooLong = (g?.longPaths ?? 0) + (report.playlistFolders?.tooLong ?? 0);
	const inTheWay = report.playlistFolders?.inTheWay ?? 0;
	const counted: [number, (n: number) => string][] = [
		[
			g?.unplayable ?? 0,
			(n) => `${plural(n, "song")} will not load on a Gemini player: it only plays MP3 and WAV.`,
		],
		[
			g?.playlistsLeftOut ?? 0,
			(n) => `${plural(n, "playlist")} left out of the Gemini library: a player lists 100 at most.`,
		],
		[
			tooLong,
			(n) =>
				`${plural(n, "song")} left out of a playlist: the file path is too long for the player.`,
		],
		[
			inTheWay,
			(n) =>
				`${plural(n, "song")} not copied into a playlist folder: another file with that name is there.`,
		],
	];
	return counted.filter(([n]) => n > 0).map(([n, say]) => say(n));
}

/** What went wrong or was left out in a format; the songs and the other formats were written. */
export function outputProblems(report: UsbExportReport): string[] {
	const out: string[] = [];
	if (report.oneLibraryError) {
		out.push(
			`The OneLibrary for the CDJ-3000X, Opus Quad, XDJ-AZ and Omnis Duo could not be written, so the old one was removed: ${report.oneLibraryError}`,
		);
	}
	if (report.seratoError) {
		out.push(`The Serato crates could not be written: ${report.seratoError}`);
	}
	if (report.virtualDjError) {
		out.push(`The VirtualDJ library could not be written: ${report.virtualDjError}`);
	}
	if (report.geminiError) {
		out.push(`The Gemini library could not be written: ${report.geminiError}`);
	}
	if (report.playlistFoldersError) {
		out.push(`The playlist folders could not be finished: ${report.playlistFoldersError}`);
	}
	return [...out, ...leftOut(report)];
}

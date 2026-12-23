import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileRemoval, RemovedSong, WhyRemovalWaits } from "#/lib/api.ts";
import { listFileRemovals, listRemovedSongs } from "#/lib/api.ts";
import { devicesPlace } from "#/lib/library-changes.ts";
import type { Place } from "#/lib/moments.ts";
import {
	deletedItemPlace,
	deletionsOf,
	goneText,
	keepConsequence,
	removalGroups,
	removalRow,
	removeConsequence,
	removersPlace,
	restorable,
	songTitle,
	timeLeft,
} from "#/lib/removals.ts";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (path: string) => path }));

const SONG = {
	audioFp: "fp",
	title: "Glue",
	artist: "Bicep",
	path: "Bicep/Glue.flac",
	by: "tour-laptop",
	here: false,
	onThisDevice: "file",
	at: 0,
} as const;

const removal = (change: Partial<typeof SONG | { by: string; here: boolean }> = {}): FileRemoval =>
	({ ...SONG, why: "missingOnly", ...change }) as FileRemoval;

const HERE = { by: "this-mac", here: true };

describe("deletedItemPlace", () => {
	it.each([
		{ by: "This device", place: { kind: "here" } },
		{
			by: "studio-mac",
			place: { kind: "devices", devices: [{ name: "studio-mac", here: false }] },
		},
	])("$by", ({ by, place }) => {
		expect(deletedItemPlace({ by })).toMatchObject(place);
	});
});

describe("removersPlace", () => {
	it.each<[string, FileRemoval[], Place]>([
		["one device", [removal(), removal()], devicesPlace(["tour-laptop"])],
		[
			"two devices",
			[removal(), removal({ by: "studio-mac" })],
			devicesPlace(["tour-laptop", "studio-mac"]),
		],
		["this device", [removal(HERE), removal(HERE)], { kind: "here" }],
		[
			"this device and another",
			[removal(HERE), removal()],
			devicesPlace(["this device", "tour-laptop"]),
		],
	])("%s", (_name, removals, place) => {
		expect(removersPlace(removals)).toEqual(place);
	});
});

describe("removalGroups", () => {
	const REASONS: FileRemoval[] = [
		{ ...SONG, why: "remoteRefused", said: "423 Locked" },
		{ ...SONG, why: "trashRefused", said: "Operation not permitted" },
		{ ...SONG, why: "clockWrong" },
		{ ...SONG, why: "noCopyKept" },
		{ ...SONG, why: "missingOnly" },
		{ ...SONG, why: "alreadyWaiting" },
		{ ...SONG, why: "editedAfter", editedBy: "studio-mac", editedAt: 5 },
		{ ...SONG, why: "tooMany", count: 30 },
	];

	it("asks one question a reason, what someone decided first", () => {
		expect(removalGroups([...REASONS, removal()]).map((g) => [g.why, g.removals.length])).toEqual([
			["tooMany", 1],
			["editedAfter", 1],
			["alreadyWaiting", 1],
			["missingOnly", 2],
			["noCopyKept", 1],
			["clockWrong", 1],
			["trashRefused", 1],
			["remoteRefused", 1],
		] satisfies [WhyRemovalWaits, number][]);
	});

	const folder = "folder";
	it.each<[string, FileRemoval, several: boolean, lines: string[]]>([
		[
			"editedAfter",
			{ ...SONG, why: "editedAfter", editedBy: "studio-mac", editedAt: 5 },
			false,
			[folder, "Changed: by studio-mac, 5 ago"],
		],
		[
			"refused by the Trash",
			{ ...SONG, why: "trashRefused", said: "Operation not permitted" },
			false,
			[folder, "Reason: Operation not permitted"],
		],
		[
			"refused there",
			{ ...SONG, why: "remoteRefused", said: "423 Locked" },
			false,
			[folder, "Reason: 423 Locked"],
		],
		["nothing of its own to say", removal(), false, [folder]],
		["one of several devices'", removal(), true, [folder, "Removed: by tour-laptop, 0 ago"]],
		[
			"this device's among several",
			removal(HERE),
			true,
			[folder, "Removed: by this device, 0 ago"],
		],
		[
			"streamed here",
			{ ...removal(), onThisDevice: "streamed" },
			false,
			[folder, "File: Streamed, no file here"],
		],
		[
			"not here",
			{ ...removal(), onThisDevice: "nothing" },
			false,
			[folder, "File: Not on this device"],
		],
	])("a row says %s", (_name, one, several, lines) => {
		const { details } = removalRow(one, { several, ago: (at) => `${at} ago` });
		expect(
			details.map((detail) =>
				detail.kind === "note" ? `${detail.field}: ${detail.text}` : detail.kind,
			),
		).toEqual(lines);
	});
});

describe("the two answers", () => {
	const streamed: FileRemoval = { ...SONG, why: "missingOnly", onThisDevice: "streamed" };
	const nothing: FileRemoval = { ...SONG, why: "missingOnly", onThisDevice: "nothing" };
	const inFolder: FileRemoval = { ...SONG, why: "noCopyKept" };

	it.each<[string, FileRemoval[], string, string]>([
		[
			"a file here",
			[removal()],
			"Every device has this song again.",
			"Its file goes to the Trash on this device, and the Remote Library keeps a copy for 30 days.",
		],
		[
			"nothing here",
			[nothing, streamed],
			"Every device has these songs again, if the Remote Library still has the file.",
			"They leave every device. The Remote Library keeps a copy for 30 days.",
		],
		[
			"nothing that keeps a copy",
			[inFolder],
			"Every device has this song again.",
			"Its file goes to the Trash on this device.",
		],
	])("%s", (_name, removals, keep, remove) => {
		expect(keepConsequence(removals)).toBe(keep);
		expect(removeConsequence(removals)).toBe(remove);
	});
});

describe("recently removed songs", () => {
	const song = (audioFp: string, deletion: string, keptUntil: number | null): RemovedSong => ({
		...SONG,
		audioFp,
		title: audioFp,
		deletion,
		keptUntil,
	});

	it("groups the songs deleted together, in the order they come", () => {
		const deletions = deletionsOf([song("a", "2", 9), song("b", "2", null), song("c", "1", 9)]);
		expect(deletions.map((d) => [d.id, d.songs.length, restorable(d).length])).toEqual([
			["2", 2, 1],
			["1", 1, 1],
		]);
	});

	it.each([
		[30 * 86_400 + 3600, "30 days left"],
		[86_400, "1 day left"],
		[3600, "less than a day left"],
	])("%i seconds: %s", (seconds, text) => {
		expect(timeLeft(1000 + seconds, 1_000_000)).toBe(text);
	});

	it.each([
		[["Glue"], "The file of Glue is gone. Removed songs are kept for 30 days."],
		[["Glue", "Opal"], "The files of Glue, Opal are gone. Removed songs are kept for 30 days."],
	])("%j", (titles, text) => {
		expect(goneText(titles)).toBe(text);
	});

	it("names a song without a title by its file", () => {
		expect(songTitle({ title: "", path: "Bicep/Glue.flac" })).toBe("Glue.flac");
	});
});

describe("what the backend says", () => {
	beforeEach(() => invoke.mockReset());

	it.each<[string, object, boolean]>([
		["too many", { why: "tooMany", count: 30 }, true],
		["too many, without how many", { why: "tooMany" }, false],
		["edited after", { why: "editedAfter", editedBy: "studio-mac", editedAt: 5 }, true],
		["edited after, without who", { why: "editedAfter", editedAt: 5 }, false],
		["refused", { why: "trashRefused", said: "no" }, true],
		["refused, without what was said", { why: "remoteRefused" }, false],
		["a reason that is no question", { why: "inGrace" }, false],
		["no reason", {}, false],
	])("a removal that waits: %s", async (_name, why, valid) => {
		invoke.mockResolvedValue([{ ...SONG, ...why }]);
		const read = listFileRemovals();
		await (valid
			? expect(read).resolves.toEqual([{ ...SONG, ...why }])
			: expect(read).rejects.toThrow());
	});

	it.each<[string, object, boolean]>([
		["kept", { deletion: "1-a", keptUntil: 5 }, true],
		["gone", { deletion: "1-a", keptUntil: null }, true],
		["without its deletion", { keptUntil: 5 }, false],
		["without until when", { deletion: "1-a" }, false],
	])("a removed song: %s", async (_name, fields, valid) => {
		invoke.mockResolvedValue([{ ...SONG, ...fields }]);
		const read = listRemovedSongs();
		await (valid
			? expect(read).resolves.toEqual([{ ...SONG, ...fields }])
			: expect(read).rejects.toThrow());
	});
});

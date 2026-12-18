import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileRemoval, RemovedSong, WhyRemovalWaits } from "#/lib/api.ts";
import { listFileRemovals, listRemovedSongs } from "#/lib/api.ts";
import {
	deletionsOf,
	deletionTitle,
	goneText,
	keepConsequence,
	onThisDevice,
	removalBy,
	removalDetail,
	removalGroups,
	removalsTitle,
	removeConsequence,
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

describe("removalsTitle", () => {
	it.each<[string, FileRemoval[], string]>([
		["one song, one device", [removal()], "tour-laptop removed 1 song"],
		["several songs, one device", [removal(), removal()], "tour-laptop removed 2 songs"],
		[
			"two devices",
			[removal(), removal({ by: "studio-mac" })],
			"2 songs removed from the shared library",
		],
		["this device", [removal(HERE), removal(HERE)], "You removed 2 songs"],
		[
			"this device and another",
			[removal(HERE), removal()],
			"2 songs removed from the shared library",
		],
	])("%s", (_name, removals, title) => {
		expect(removalsTitle(removals)).toBe(title);
	});

	it.each([
		[removal(), "tour-laptop"],
		[removal(HERE), "this device"],
	])("who removed %o", (one, by) => {
		expect(removalBy(one)).toBe(by);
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

	it.each<[WhyRemovalWaits, string | null]>([
		["editedAfter", "changed by studio-mac, 5 ago"],
		["trashRefused", "Operation not permitted"],
		["remoteRefused", "423 Locked"],
		["tooMany", null],
		["missingOnly", null],
	])("%s says what only the song knows", (why, text) => {
		const one = REASONS.find((r) => r.why === why);
		expect(one && removalDetail(one, (at) => `${at} ago`)).toBe(text);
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

	it.each([
		[removal(), null],
		[streamed, "Streamed, no file here"],
		[nothing, "Not on this device"],
	])("what is here of %o", (one, text) => {
		expect(onThisDevice(one)).toBe(text);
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
		expect(deletions.map((d) => [d.id, deletionTitle(d), restorable(d).length])).toEqual([
			["2", "2 songs", 1],
			["1", "c", 1],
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
		[["Glue"], "The file of Glue is gone. The Remote Library keeps removed songs for 30 days."],
		[
			["Glue", "Opal"],
			"The files of Glue, Opal are gone. The Remote Library keeps removed songs for 30 days.",
		],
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

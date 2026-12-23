import { describe, expect, it } from "vitest";
import { type Failure, failureGroups, readFailure } from "#/lib/failures.ts";

describe("readFailure", () => {
	it.each<[string, Failure]>([
		[
			"Bicep/Isles/Glue.mp3: did not answer in time",
			{ path: ["Bicep", "Isles", "Glue.mp3"], reason: "did not answer in time" },
		],
		["Glue.flac: HTTP 500: gone", { path: ["Glue.flac"], reason: "HTTP 500: gone" }],
		[
			"studio-nas is out of reach: timed out",
			{ path: [], reason: "studio-nas is out of reach: timed out" },
		],
	])("%s", (message, failure) => {
		expect(readFailure(message)).toEqual(failure);
	});
});

describe("failureGroups", () => {
	const at = (path: string, reason: string, undone?: string): Failure => ({
		path: path.split("/"),
		reason,
		...(undone === undefined ? {} : { undone }),
	});

	it("says each reason once, over the files it was the reason for", () => {
		const groups = failureGroups([
			at("a/1.mp3", "did not answer in time", "Not uploaded"),
			at("b/2.mp3", "no such file"),
			at("a/3.mp3", "did not answer in time", "Not uploaded"),
		]);
		expect(groups.map((g) => [g.title, g.count, g.rows.length])).toEqual([
			["Not uploaded: did not answer in time", 2, 2],
			["no such file", 1, 1],
		]);
	});

	it("keeps one reason apart for files it stopped in different ways", () => {
		const groups = failureGroups([
			at("1.mp3", "timed out", "Not uploaded"),
			at("2.mp3", "timed out", "Not removed"),
		]);
		expect(groups).toHaveLength(2);
	});

	it("counts a failure that is about no file without a row", () => {
		const [group] = failureGroups([{ path: [], reason: "studio-nas is out of reach" }]);
		expect(group).toMatchObject({ count: 1, rows: [], fix: "Check the connection." });
	});

	it.each<[reason: string, title: string, fix: string | null]>([
		[
			"a file is already at that path",
			"A file is already at the new path",
			"Nothing was overwritten. Remove or rename the file that is there, then sync again.",
		],
		["403 Forbidden", "403 Forbidden", "Check the key's permissions and bucket name."],
		["no such file", "no such file", "Rescan your library."],
		["something else", "something else", null],
	])("%s", (reason, title, fix) => {
		expect(failureGroups([at("1.mp3", reason)])).toMatchObject([{ title, fix }]);
	});
});

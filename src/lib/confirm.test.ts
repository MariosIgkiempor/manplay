import { describe, expect, it } from "vitest";
import {
	answerConfirm,
	askConfirm,
	discardEditsQuestion,
	removeForEveryoneQuestion,
	streamOnlyQuestion,
} from "./confirm.ts";

const QUESTION = { title: "Remove it?", confirmLabel: "Remove" };

describe("askConfirm", () => {
	it.each([true, false])("resolves to the answer %s", async (answer) => {
		const asked = askConfirm(QUESTION);
		answerConfirm(answer);
		await expect(asked).resolves.toBe(answer);
	});

	it("leaves a question unconfirmed when another replaces it", async () => {
		const first = askConfirm(QUESTION);
		const second = askConfirm(QUESTION);
		await expect(first).resolves.toBe(false);
		answerConfirm(true);
		await expect(second).resolves.toBe(true);
	});

	it("ignores an answer when nothing is asked", () => {
		expect(() => answerConfirm(true)).not.toThrow();
	});
});

describe("removeForEveryoneQuestion", () => {
	it.each<[string, readonly string[], number, string, readonly string[]]>([
		[
			"a song",
			["Glue.flac"],
			1,
			"Remove “Glue.flac” for everyone in Booth Library?",
			["It goes to the Trash on every device.", "Kept for 30 days in Recently deleted."],
		],
		[
			"a folder of 25",
			["Bicep"],
			25,
			"Remove “Bicep” for everyone in Booth Library?",
			["25 songs go to the Trash on every device.", "Kept for 30 days in Recently deleted."],
		],
		[
			"two folders with more than go without asking",
			["Bicep", "Kas"],
			26,
			"Remove 2 items for everyone in Booth Library?",
			[
				"26 songs go to the Trash on every device.",
				"Kept for 30 days in Recently deleted.",
				"More than 25 at once need one more OK.",
			],
		],
	])("%s", (_name, names, songs, title, lines) => {
		expect(removeForEveryoneQuestion(names, songs, "Booth Library")).toMatchObject({
			title,
			lines,
		});
	});
});

describe("streamOnlyQuestion", () => {
	it.each([
		{
			device: "folder",
			count: 1,
			first: "Its file goes to the Trash.",
			destructive: true,
		},
		{
			device: "streamed",
			count: 1,
			first: "Its file may be cleared from this phone.",
			destructive: false,
		},
		{
			device: "streamed",
			count: 3,
			first: "Their files may be cleared from this phone.",
			destructive: false,
		},
	] as const)("$device, $count", ({ device, count, first, destructive }) => {
		const question = streamOnlyQuestion(count, device);
		expect(question.lines?.[0]).toBe(first);
		expect(question.destructive).toBe(destructive);
	});
});

describe("discardEditsQuestion", () => {
	it.each([
		[1, "Discard your BPM, key and grid edits to this song?"],
		[12, "Discard your BPM, key and grid edits to 12 songs?"],
	])("%i", (count, title) => {
		expect(discardEditsQuestion(count).title).toBe(title);
	});
});

import { describe, expect, it } from "vitest";
import { clashingSongs, oneOfClashes } from "#/lib/one-of-clashes.ts";

const ENERGY = { name: "Energy", oneOf: true };
const GENRE = { name: "Genre", oneOf: false };
const song = (id: number, ...tags: string[]) => ({ id, tags });

describe("oneOfClashes", () => {
	it("finds a song holding two branches of a one-of tag", () => {
		expect(oneOfClashes([song(1, "Energy/Low", "Energy/Mid")], [ENERGY])).toEqual([
			{
				trackId: 1,
				group: "Energy",
				branches: [
					{ label: "Low", keep: "Energy/Low" },
					{ label: "Mid", keep: "Energy/Mid" },
				],
			},
		]);
	});

	it("lets a song hold one branch, deeper levels of it, and the tag itself", () => {
		expect(oneOfClashes([song(1, "Energy", "Energy/Low", "Energy/Low/Soft")], [ENERGY])).toEqual(
			[],
		);
	});

	it("names a branch the song holds only deeper down by the tag it has", () => {
		const [clash] = oneOfClashes([song(1, "Energy/Low/Soft", "Energy/Mid")], [ENERGY]);
		expect(clash?.branches).toEqual([
			{ label: "Low", keep: "Energy/Low/Soft" },
			{ label: "Mid", keep: "Energy/Mid" },
		]);
	});

	it("ignores tags that are not one-of, and names that only start alike", () => {
		expect(
			oneOfClashes(
				[song(1, "Genre/House", "Genre/Techno"), song(2, "Energy/Low", "Energetic/Mid")],
				[ENERGY, GENRE],
			),
		).toEqual([]);
	});

	it("matches case as tag names do", () => {
		expect(oneOfClashes([song(1, "energy/low", "Energy/LOW", "ENERGY/Mid")], [ENERGY])).toEqual([
			{
				trackId: 1,
				group: "Energy",
				branches: [
					{ label: "low", keep: "energy/low" },
					{ label: "Mid", keep: "ENERGY/Mid" },
				],
			},
		]);
	});

	it("counts each song once, however many tags it clashes on", () => {
		const clashes = oneOfClashes(
			[song(1, "Energy/Low", "Energy/Mid", "Mood/Dark", "Mood/Bright"), song(2, "Energy/Low")],
			[ENERGY, { name: "Mood", oneOf: true }],
		);
		expect(clashes).toHaveLength(2);
		expect(clashingSongs(clashes)).toBe(1);
	});
});

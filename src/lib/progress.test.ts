import { describe, expect, it } from "vitest";
import { itemName, jobItems, progressCount, timeLeftText } from "#/lib/progress.ts";

describe("progress wording", () => {
	it("counts plain progress, and a job's progress in what it moves", () => {
		expect(progressCount(3, 1200)).toBe("3 of 1,200");
		expect(progressCount(3, 12, "backup")).toBe("3 of 12 files");
		expect(progressCount(0, 1, "analysis")).toBe("0 of 1 song");
		expect(jobItems("waveformUpload", 2)).toBe("2 waveforms");
	});

	it("names the item a job is on without its folders", () => {
		expect(itemName("Music/House/Track.mp3")).toBe("Track.mp3");
		expect(itemName("C:\\Music\\Track.mp3")).toBe("Track.mp3");
		expect(itemName("Backing up Music/House/Track.mp3")).toBe("Backing up Track.mp3");
	});

	it("says the time left once it can tell", () => {
		expect(timeLeftText(null)).toBe("Working out the time left…");
		expect(timeLeftText(90_000)).toMatch(/^About .+ to go$/);
	});
});

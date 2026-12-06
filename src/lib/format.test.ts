import { describe, expect, it } from "vitest";
import { dayLabel, timeInDay } from "#/lib/format.ts";

const NOW = new Date(2026, 11, 6, 15, 0).getTime();
const at = (year: number, month: number, day: number, hour = 12, minute = 0) =>
	new Date(year, month, day, hour, minute).getTime() / 1000;

describe("dayLabel", () => {
	it.each([
		["earlier today", at(2026, 11, 6, 0), "Today"],
		["late yesterday", at(2026, 11, 5, 23), "Yesterday"],
		[
			"this year",
			at(2026, 10, 29),
			new Date(2026, 10, 29).toLocaleDateString(undefined, {
				weekday: "short",
				day: "numeric",
				month: "short",
			}),
		],
		[
			"last year",
			at(2025, 11, 30),
			new Date(2025, 11, 30).toLocaleDateString(undefined, {
				weekday: "short",
				day: "numeric",
				month: "short",
				year: "numeric",
			}),
		],
	])("names %s", (_name, unixSeconds, label) => {
		expect(dayLabel(unixSeconds, NOW)).toBe(label);
	});
});

describe("timeInDay", () => {
	it("says how long ago for today", () => {
		expect(timeInDay(at(2026, 11, 6, 13), NOW)).toBe("2 hours ago");
	});

	it("says the time of day for an earlier day", () => {
		expect(timeInDay(at(2026, 11, 4, 9, 5), NOW)).toBe(
			new Date(2026, 11, 4, 9, 5).toLocaleTimeString(undefined, {
				hour: "numeric",
				minute: "2-digit",
			}),
		);
	});
});

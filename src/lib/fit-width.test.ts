import { describe, expect, it } from "vitest";
import { fitOrInitial, fitWidth, type NameWidth } from "#/lib/fit-width.ts";

const RANGE = { min: 200, max: 400 };
const whole = (width: number): NameWidth => ({ shown: width, whole: width });

describe("fitWidth", () => {
	it.each<[string, NameWidth[], number]>([
		["no names", [], 200],
		["every name shows whole", [whole(40), whole(120)], 200],
		["one name is cut off", [whole(40), { shown: 80, whole: 110 }], 231],
		["the name most cut off decides, not the longest", [whole(150), { shown: 20, whole: 90 }], 271],
		["a name that needs exactly the widest", [{ shown: 1, whole: 200 }], 400],
		["a name too long for the widest", [{ shown: 80, whole: 900 }], 400],
	])("%s", (_, names, fit) => {
		expect(fitWidth(names, RANGE)).toBe(fit);
	});
});

describe("fitOrInitial", () => {
	it.each([
		["wider than the fit", 300, 260, 260],
		["narrower than the fit", 200, 260, 260],
		["at its first width", 240, 260, 260],
		["at the fit already", 260, 260, 240],
		["the fit is its first width", 240, 240, 240],
	])("%s", (_, current, fit, to) => {
		expect(fitOrInitial(current, fit, 240)).toBe(to);
	});
});

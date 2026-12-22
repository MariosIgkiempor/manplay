import { describe, expect, it } from "vitest";
import { onTouchScreen } from "./demo-finger.ts";

describe("a media query as a touch screen answers it", () => {
	it.each([
		["(pointer: coarse)", "(min-width: 0px)"],
		["(pointer:coarse)", "(min-width: 0px)"],
		["(pointer: fine)", "(max-width: 0px)"],
		["(hover: hover)", "(max-width: 0px)"],
		["(pointer: coarse) and (max-width: 639px)", "(min-width: 0px) and (max-width: 639px)"],
		["(prefers-reduced-motion: reduce)", "(prefers-reduced-motion: reduce)"],
		["(max-width: 639px)", "(max-width: 639px)"],
	])("%s: %s", (query, answered) => {
		expect(onTouchScreen(query)).toBe(answered);
	});
});

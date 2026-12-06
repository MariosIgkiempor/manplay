import { describe, expect, it } from "vitest";
import { keyLabel, platformOf } from "./platform.ts";

describe("platformOf", () => {
	it.each([
		[
			"mac",
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
		],
		[
			"windows",
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0",
		],
		[
			"linux",
			"Mozilla/5.0 (X11; Ubuntu; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/60.5 Safari/605.1.15",
		],
		["mac", ""],
	])("reads %s from the user agent", (platform, userAgent) => {
		expect(platformOf(userAgent)).toBe(platform);
	});
});

describe("keyLabel", () => {
	it("keeps Mac symbols on a Mac", () => {
		expect(keyLabel("⌘⌫", true)).toBe("⌘⌫");
	});

	it("spells keys out on Windows and Linux", () => {
		expect(keyLabel("⌘K", false)).toBe("Ctrl+K");
		expect(keyLabel("⌘⌫", false)).toBe("Del");
		expect(keyLabel("⇧← ⇧→", false)).toBe("Shift+← Shift+→");
		expect(keyLabel("⌘↵", false)).toBe("Ctrl+Enter");
		expect(keyLabel("⇧, ⇧.", false)).toBe("Shift+, Shift+.");
		expect(keyLabel("Move the grid 10 ms (⌥ 1 ms)", false)).toBe("Move the grid 10 ms (Alt 1 ms)");
	});
});

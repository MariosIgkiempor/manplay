import { describe, expect, it } from "vitest";
import {
	DEFAULT_PLAYER_SETTINGS,
	readPlayerSettings,
	savePlayerSetting,
} from "#/lib/player-settings.ts";

/** A localStorage of its own for each test. */
function memory(entries: Record<string, string> = {}) {
	const items = new Map(Object.entries(entries));
	return {
		items,
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => void items.set(key, value),
	};
}

describe("player settings", () => {
	it("start from the defaults on a device that kept none", () => {
		expect(readPlayerSettings(memory())).toEqual(DEFAULT_PLAYER_SETTINGS);
		expect(readPlayerSettings(null)).toEqual(DEFAULT_PLAYER_SETTINGS);
	});

	it("come back as they were saved", () => {
		const store = memory();
		savePlayerSetting("volume", 0.25, store);
		savePlayerSetting("muted", true, store);
		savePlayerSetting("shuffle", true, store);
		savePlayerSetting("repeat", "one", store);
		expect(readPlayerSettings(store)).toEqual({
			volume: 0.25,
			muted: true,
			shuffle: true,
			repeat: "one",
		});
		expect(store.items.get("manplay.player.repeat")).toBe('"one"');
	});

	it("fall back one at a time when what is stored cannot be read", () => {
		const store = memory({
			"manplay.player.volume": "7",
			"manplay.player.muted": "not json",
			"manplay.player.shuffle": "true",
			"manplay.player.repeat": '"sometimes"',
		});
		expect(readPlayerSettings(store)).toEqual({ ...DEFAULT_PLAYER_SETTINGS, shuffle: true });
	});

	it("are not lost when storage refuses to save", () => {
		const refusing = {
			setItem: () => {
				throw new Error("full");
			},
		};
		expect(() => savePlayerSetting("volume", 0.5, refusing)).not.toThrow();
	});
});

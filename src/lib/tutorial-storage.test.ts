import { describe, expect, it } from "vitest";
import { type KeptIn, sandboxStorage } from "#/lib/tutorial-storage.ts";

function deviceWith(entries: Record<string, string>) {
	const items = new Map(Object.entries(entries));
	const device: KeptIn = {
		getItem: (key) => items.get(key) ?? null,
		setItem: (key, value) => void items.set(key, value),
		removeItem: (key) => void items.delete(key),
	};
	return { items, device };
}

describe("sandboxStorage", () => {
	it.each([
		["manplay.player.queue", '{"queue":[1]}'],
		["manplay.sidebar-collapsed", "1"],
		["manplay.perform.view", '{"controls":"none"}'],
	])("neither shows nor changes the device's %s", (key, own) => {
		const { items, device } = deviceWith({ [key]: own });
		const storage = sandboxStorage(device);
		expect(storage.getItem(key)).toBeNull();
		storage.setItem(key, "made up");
		expect(storage.getItem(key)).toBe("made up");
		storage.removeItem(key);
		expect(storage.getItem(key)).toBeNull();
		expect(items.get(key)).toBe(own);
	});

	it.each([
		"manplay.tutorial",
		"manplay.theme",
		"manplay.shortcuts",
	])("reads and keeps the device's own %s", (key) => {
		const { items, device } = deviceWith({ [key]: "before" });
		const storage = sandboxStorage(device);
		expect(storage.getItem(key)).toBe("before");
		storage.setItem(key, "after");
		expect(items.get(key)).toBe("after");
		storage.removeItem(key);
		expect(items.has(key)).toBe(false);
	});

	it("forgets only its own when cleared", () => {
		const { items, device } = deviceWith({ "manplay.theme": "dark" });
		const storage = sandboxStorage(device);
		storage.setItem("manplay.files.view", "x");
		expect(storage.length).toBe(1);
		expect(storage.key(0)).toBe("manplay.files.view");
		storage.clear();
		expect(storage.length).toBe(0);
		expect(items.get("manplay.theme")).toBe("dark");
	});
});

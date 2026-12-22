import { describe, expect, it } from "vitest";
import { phoneStorage } from "./demo-frames.ts";

function storageWith(entries: Record<string, string>): Storage {
	const items = new Map(Object.entries(entries));
	return {
		get length() {
			return items.size;
		},
		key: (index) => [...items.keys()][index] ?? null,
		getItem: (key) => items.get(key) ?? null,
		setItem: (key, value) => void items.set(key, value),
		removeItem: (key) => void items.delete(key),
		clear: () => items.clear(),
	};
}

describe("the iPhone's own storage in the demo", () => {
	it("neither shows nor changes what the computer beside it kept", () => {
		const shared = storageWith({ "manplay.tutorial-sandbox": "perform" });
		const phone = phoneStorage(shared);
		expect(phone.getItem("manplay.tutorial-sandbox")).toBeNull();
		phone.setItem("manplay.tutorial-sandbox", "listen");
		phone.clear();
		expect(shared.getItem("manplay.tutorial-sandbox")).toBe("perform");
	});

	it("is still there when the phone loads again", () => {
		const shared = storageWith({});
		phoneStorage(shared).setItem("manplay.tutorial-sandbox", "listen");
		const again = phoneStorage(shared);
		expect(again.getItem("manplay.tutorial-sandbox")).toBe("listen");
		expect([again.length, again.key(0)]).toEqual([1, "manplay.tutorial-sandbox"]);
		again.removeItem("manplay.tutorial-sandbox");
		expect(shared.length).toBe(0);
	});
});

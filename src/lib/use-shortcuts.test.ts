import { describe, expect, it } from "vitest";
import { holdShortcuts, shortcutFor } from "#/lib/use-shortcuts.ts";

const SPACE = {
	code: "Space",
	key: " ",
	shiftKey: false,
	altKey: false,
	metaKey: false,
	ctrlKey: false,
} as KeyboardEvent;

const action = () => shortcutFor(SPACE, "app")?.id ?? null;

describe("holdShortcuts", () => {
	it("quiets an action's keys until let go", () => {
		expect(action()).toBe("play");
		const release = holdShortcuts(["play"]);
		expect(action()).toBeNull();
		release();
		expect(action()).toBe("play");
	});

	it("keeps them quiet while any holder still holds them", () => {
		const first = holdShortcuts(["play"]);
		const second = holdShortcuts(["play", "mute"]);
		first();
		expect(action()).toBeNull();
		second();
		expect(action()).toBe("play");
	});
});

import { describe, expect, it } from "vitest";
import { phoneTabOf } from "#/lib/phone-tabs.ts";

describe("phoneTabOf", () => {
	it.each([
		["/", "library"],
		["/playlists", "playlists"],
		["/playlists/3", "playlists"],
		["/smart/2", "playlists"],
		["/tags/Genre/House", "tags"],
		["/tagsomething", "more"],
		["/sync", "sync"],
		["/history", "sync"],
		["/deleted", "sync"],
		["/settings", "more"],
		["/usb", "more"],
		["/rekordbox", "more"],
		["/backups", "more"],
		["/remote", "sync"],
		["/remote/add", "sync"],
	])("puts %s under %s", (path, tab) => {
		expect(phoneTabOf(path)).toBe(tab);
	});
});

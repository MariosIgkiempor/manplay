import { describe, expect, it } from "vitest";
import {
	arrive,
	type PhoneStacks,
	screenParts,
	showDetails,
	startStacks,
	topPage,
} from "#/lib/phone-stacks.ts";
import { PAGE_PART, ScreenMemory } from "#/lib/screen-memory.ts";

const go = (stacks: PhoneStacks, href: string, screen: number | null = null) =>
	arrive(stacks, { href, screen, replaces: false }).stacks;

describe("ScreenMemory", () => {
	it("keeps a search while another tab is shown", () => {
		const memory = new ScreenMemory();
		const library = startStacks("/");
		memory.notesOf(topPage(library).id, PAGE_PART).set("search", "low");
		const away = go(library, "/playlists", topPage(go(library, "/playlists")).id);
		memory.keepOnly(screenParts(away));
		const back = go(away, "/", topPage(library).id);
		expect(memory.notesOf(topPage(back).id, PAGE_PART).get("search")).toBe("low");
	});

	it("forgets a page that went back off its stack, opened again or not", () => {
		const memory = new ScreenMemory();
		const list = startStacks("/playlists");
		const playlist = go(list, "/playlists/3");
		memory.notesOf(topPage(playlist).id, PAGE_PART).set("song-sort", "bpm");
		const closed = go(playlist, "/playlists", topPage(list).id);
		memory.keepOnly(screenParts(closed));
		const again = go(closed, "/playlists/3");
		expect(memory.notesOf(topPage(again).id, PAGE_PART).size).toBe(0);
		expect(memory.notesOf(topPage(playlist).id, PAGE_PART).size).toBe(0);
	});

	it("forgets details closed over a page that stays", () => {
		const memory = new ScreenMemory();
		const open = showDetails(startStacks("/"), [{ kind: "artist", name: "Halden" }]).stacks;
		const page = topPage(open).id;
		memory.notesOf(page, PAGE_PART).set("search", "hal");
		memory.notesOf(page, "artist:Halden").set("list-sort", "bpm");
		memory.keepOnly(screenParts(open));
		expect(memory.notesOf(page, "artist:Halden").get("list-sort")).toBe("bpm");
		memory.keepOnly(screenParts(showDetails(open, []).stacks));
		expect(memory.notesOf(page, "artist:Halden").size).toBe(0);
		expect(memory.notesOf(page, PAGE_PART).get("search")).toBe("hal");
	});
});

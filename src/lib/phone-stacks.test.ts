import { describe, expect, it } from "vitest";
import type { DetailView } from "#/context/detail-context.ts";
import {
	arrive,
	clearRoot,
	type Move,
	type PhoneStacks,
	pageUnder,
	placeOf,
	remember,
	screenBehind,
	screenIds,
	showDetails,
	startStacks,
	topPage,
	topScreen,
} from "#/lib/phone-stacks.ts";

const ALBUM: DetailView = { kind: "album", key: "vacancy" };
const ARTIST: DetailView = { kind: "artist", name: "Halden" };
const SONG: DetailView = { kind: "song", trackId: 7 };
const NEXT_SONG: DetailView = { kind: "song", trackId: 8 };

const link = (stacks: PhoneStacks, href: string) =>
	arrive(stacks, { href, screen: null, replaces: false });
const openPages = (stacks: PhoneStacks, ...hrefs: string[]) =>
	hrefs.reduce((now, href) => link(now, href).stacks, stacks);
const backTo = (stacks: PhoneStacks, screen: number, href: string) =>
	arrive(stacks, { href, screen, replaces: false });
const pagesOf = (stacks: PhoneStacks) => stacks.tabs[stacks.tab].map((page) => page.href);
const left = (title: string, scrollTop = 0) => ({ title, scrollTop });

describe("startStacks", () => {
	it.each([
		{ href: "/", tab: "library", pages: ["/"] },
		{ href: "/playlists/", tab: "playlists", pages: ["/playlists"] },
		{ href: "/playlists/3", tab: "playlists", pages: ["/playlists", "/playlists/3"] },
		{ href: "/settings?section=about", tab: "more", pages: ["/more", "/settings?section=about"] },
	])("opens $href over its tab's own page", ({ href, tab, pages }) => {
		const stacks = startStacks(href);
		expect(stacks.tab).toBe(tab);
		expect(pagesOf(stacks).map((page) => page.replace(/(.)\/$/, "$1"))).toEqual(pages);
	});
});

describe("arrive", () => {
	it("pushes a link onto the tab it was pressed in, whatever tab the page is listed under", () => {
		const { stacks, move } = link(openPages(startStacks("/sync"), "/remote"), "/files");
		expect(move).toBe("push");
		expect(stacks.tab).toBe("sync");
		expect(pagesOf(stacks)).toEqual(["/sync", "/remote", "/files"]);
	});

	it("pushes a page opened from itself with another search, to go back to the first", () => {
		const before = openPages(startStacks("/more"), "/settings");
		const { stacks, move } = link(before, "/settings?section=about");
		expect(move).toBe("push");
		expect(pagesOf(stacks)).toEqual(["/more", "/settings", "/settings?section=about"]);
	});

	it.each([
		{
			name: "its search is replaced (a tab, a filter)",
			href: "/remote?tab=members",
			replaces: true,
		},
		{ name: "the link is to where it is", href: "/remote", replaces: false },
	])("keeps the screen when $name", ({ href, replaces }) => {
		const before = openPages(startStacks("/sync"), "/remote");
		const { stacks, move } = arrive(before, { href, screen: null, replaces });
		expect(move).toBe("none");
		expect(topPage(stacks).id).toBe(topPage(before).id);
		expect(pagesOf(stacks)).toEqual(["/sync", href]);
	});

	it.each([
		{ replaces: true },
		{ replaces: false },
	])("goes back when a page leads to the one under it (replacing: $replaces)", ({ replaces }) => {
		const before = openPages(startStacks("/sync"), "/remote", "/remote?review=both");
		const { stacks, move } = arrive(before, { href: "/remote", screen: null, replaces });
		expect(move).toBe("pop");
		expect(pagesOf(stacks)).toEqual(["/sync", "/remote"]);
	});

	it.each<{ name: string; from: string[]; href: string; tab: string; pages: string[]; move: Move }>(
		[
			{
				name: "a tab's own page",
				from: ["/playlists"],
				href: "/playlists/2",
				tab: "playlists",
				pages: ["/playlists", "/playlists/2"],
				move: "push",
			},
			{
				name: "another page of the tab",
				from: ["/playlists", "/playlists/1", "/tags/House"],
				href: "/playlists/2",
				tab: "playlists",
				pages: ["/playlists", "/playlists/2"],
				move: "none",
			},
			{
				name: "a page of another tab",
				from: ["/sync", "/remote"],
				href: "/metadata",
				tab: "more",
				pages: ["/more", "/metadata"],
				move: "none",
			},
			{
				name: "a page over the library, to the library",
				from: ["/", "/playlists/1"],
				href: "/",
				tab: "library",
				pages: ["/"],
				move: "pop",
			},
		],
	)("opens a page asked for from outside in its own tab, from $name", (example) => {
		const [first = "/", ...rest] = example.from;
		const before = openPages(startStacks(first), ...rest);
		const { stacks, move } = arrive(before, {
			href: example.href,
			screen: null,
			replaces: false,
			inOwnTab: true,
		});
		expect(stacks.tab).toBe(example.tab);
		expect(pagesOf(stacks)).toEqual(example.pages);
		expect(move).toBe(example.move);
	});

	it("puts a page that replaces the last one in its place", () => {
		const before = openPages(startStacks("/tags"), "/tags/House");
		const { stacks, move } = arrive(before, {
			href: "/tags/Deep House",
			screen: null,
			replaces: true,
		});
		expect(move).toBe("none");
		expect(pagesOf(stacks)).toEqual(["/tags", "/tags/Deep House"]);
	});

	it("pops everything over the screen it goes back to", () => {
		const before = openPages(startStacks("/tags"), "/tags/A", "/tags/B", "/tags/C");
		const [, first] = before.tabs.tags;
		const { stacks, move } = backTo(before, first?.id ?? 0, "/tags/A");
		expect(move).toBe("pop");
		expect(pagesOf(stacks)).toEqual(["/tags", "/tags/A"]);
	});

	it("goes to another tab at once, where it was left", () => {
		const playlist = openPages(startStacks("/playlists"), "/playlists/3");
		const tags = backTo(playlist, playlist.tabs.tags[0].id, "/tags");
		expect(tags.move).toBe("none");
		expect(tags.stacks.tab).toBe("tags");
		const back = backTo(tags.stacks, topPage(playlist).id, "/playlists/3");
		expect(back.move).toBe("none");
		expect(pagesOf(back.stacks)).toEqual(["/playlists", "/playlists/3"]);
	});

	it("takes a link to a tab's own page to that tab, with nothing over it", () => {
		const library = showDetails(startStacks("/"), [ALBUM]).stacks;
		const sync = backTo(library, library.tabs.sync[0].id, "/sync").stacks;
		const { stacks, move } = link(sync, "/");
		expect(move).toBe("none");
		expect(stacks.tab).toBe("library");
		expect(topPage(stacks).details).toEqual([]);
	});

	it("treats a screen that has already been left as a link", () => {
		const { stacks, move } = backTo(startStacks("/tags"), 99, "/tags/A");
		expect(move).toBe("push");
		expect(pagesOf(stacks)).toEqual(["/tags", "/tags/A"]);
	});
});

describe("showDetails", () => {
	it.each<{ name: string; before: DetailView[]; after: DetailView[]; move: Move }>([
		{ name: "the first details are pushed", before: [], after: [ALBUM], move: "push" },
		{ name: "deeper is pushed", before: [ALBUM], after: [ALBUM, ARTIST], move: "push" },
		{ name: "back is popped", before: [ALBUM, ARTIST], after: [ALBUM], move: "pop" },
		{ name: "closing them all is one pop", before: [ALBUM, ARTIST], after: [], move: "pop" },
		{ name: "the next song takes its place", before: [SONG], after: [NEXT_SONG], move: "none" },
		{ name: "other details are at once", before: [ALBUM, ARTIST], after: [SONG], move: "none" },
	])("$name", ({ before, after, move }) => {
		const shown = showDetails(startStacks("/"), before).stacks;
		const change = showDetails(shown, after);
		expect(change.move).toBe(move);
		expect(topPage(change.stacks).details.map((screen) => screen.view)).toEqual(after);
	});

	it("keeps the screens that stay, with how they were left", () => {
		const album = remember(
			showDetails(startStacks("/"), [ALBUM]).stacks,
			left("Library", 400),
			left("Vacancy", 120),
		);
		const artist = showDetails(album, [ALBUM, ARTIST]).stacks;
		const back = showDetails(artist, [ALBUM]).stacks;
		expect(topScreen(back)).toMatchObject({ title: "Vacancy", scrollTop: 120 });
		expect(topPage(back).scrollTop).toBe(400);
	});

	it("gives each details a screen of their own", () => {
		const shown = showDetails(startStacks("/"), [ALBUM, ALBUM, ALBUM]).stacks;
		expect(new Set(topPage(shown).details.map((screen) => screen.id)).size).toBe(3);
	});
});

describe("going back through pages and details", () => {
	const album = remember(
		showDetails(startStacks("/"), [ALBUM]).stacks,
		left("Library"),
		left("Vacancy"),
	);
	const tag = link(album, "/tags/House").stacks;

	it("shows a page's details again under the page opened from them", () => {
		expect(tag.tab).toBe("library");
		expect(topPage(tag).details).toEqual([]);
		expect(screenBehind(tag)).toMatchObject({ title: "Vacancy" });
		const under = pageUnder(tag, topPage(tag).id);
		expect(under?.details).toHaveLength(1);
	});

	it("names each bar's way back after the screen it shows", () => {
		expect(placeOf(startStacks("/"))).toMatchObject({
			tab: "library",
			pageBack: null,
			detailBack: null,
		});
		expect(placeOf(album)).toMatchObject({ tab: "library", pageBack: null, detailBack: "Library" });
		expect(placeOf(tag)).toMatchObject({ tab: "library", pageBack: "Vacancy", detailBack: null });
		// Opened straight on a page: its tab's own page was never shown, so it has the tab's name.
		expect(placeOf(startStacks("/settings")).pageBack).toBe("More");
	});

	it("goes all the way back to a tab's own page without its details", () => {
		expect(clearRoot(tag).tabs.library[0].details).toEqual([]);
		expect(clearRoot(album)).toBe(album);
	});

	it("forgets screens once they are off every stack", () => {
		const before = screenIds(tag);
		const after = screenIds(backTo(tag, tag.tabs.library[0].id, "/").stacks);
		expect(before.has(topPage(tag).id)).toBe(true);
		expect(after.has(topPage(tag).id)).toBe(false);
	});
});

describe("remember", () => {
	it("keeps the last title while the header has none to read", () => {
		const named = remember(startStacks("/"), left("Library", 10), null);
		const again = remember(named, { title: null, scrollTop: 30 }, null);
		expect(topPage(again)).toMatchObject({ title: "Library", scrollTop: 30 });
	});
});

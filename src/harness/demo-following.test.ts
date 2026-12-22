import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ChapterId } from "#/lib/tutorial.ts";
import {
	type FollowingAction,
	type FollowingEvent,
	follow,
	type Href,
	pageOn,
	sameAddress,
	VISITOR_LEADS,
} from "./demo-following.ts";
import type { FakeDevice } from "./fake-backend.ts";

describe("the page a device follows the other one to", () => {
	it.each<[Href, Href | null]>([
		["/", "/"],
		["/?device=iphone", "/"],
		["/playlists/2", "/playlists/2"],
		["/tags/Genre%2FHouse", "/tags/Genre%2FHouse"],
		["/smart/3", "/smart/3"],
		["/remote?tab=settings", "/remote?tab=settings"],
		["/sync", "/remote"],
		["/playlists", null],
		["/tags/", null],
		["/more", null],
		["/smart/folder/2", null],
		["/getting-started", "/getting-started"],
	])("the computer, from the phone's %s: %s", (href, page) => {
		expect(pageOn("computer", href)).toBe(page);
	});

	it.each<[Href, Href | null]>([
		["/", "/"],
		["/playlists/2", "/playlists/2"],
		["/metadata", "/metadata"],
		["/remote", "/remote"],
		["/usb?mount=%2FVolumes%2FDJ%20STICK", "/usb"],
		["/getting-started", "/getting-started"],
		["/perform?list=playlist%3A2", null],
		["/import/1", null],
		["/backups/2", null],
	])("the phone, from the computer's %s: %s", (href, page) => {
		expect(pageOn("iphone", href)).toBe(page);
	});

	// The routes say themselves which device they are for; the lists above have to say the same.
	const folder = new URL("../routes/", import.meta.url);
	const routes = readdirSync(folder).map((file) => {
		const source = readFileSync(new URL(file, folder), "utf8");
		const path = /createFileRoute\("([^"]+)"\)/.exec(source)?.[1] ?? "/";
		return { path: path.replace(/\$\w*/g, "1"), source };
	});
	const forComputers = routes.filter(({ source }) => source.includes("<ComputerOnly"));
	const forPhones = routes.filter(({ source }) => source.includes('<Navigate to="/" replace'));

	it("finds the pages only one device has", () => {
		expect(forComputers.length).toBeGreaterThan(5);
		expect(forPhones.length).toBeGreaterThan(2);
	});

	it.each(forComputers)("the phone does not follow to $path", ({ path }) => {
		expect(pageOn("iphone", path)).toBeNull();
	});

	it.each(forPhones)("the computer does not show the phone's $path", ({ path }) => {
		expect(pageOn("computer", path)).toBeNull();
	});
});

describe("telling addresses apart", () => {
	it.each<[Href, Href, boolean]>([
		["/", "/?device=iphone", true],
		["/tags/", "/tags", true],
		["/remote", "/remote?tab=settings", false],
		["/playlists/1", "/playlists/2", false],
	])("%s and %s: %s", (first, second, same) => {
		expect(sameAddress(first, second)).toBe(same);
	});
});

/** What `device` does about `events`, in order, from having just loaded. */
function actionsOn(device: FakeDevice, events: readonly FollowingEvent[]): FollowingAction[] {
	let following = VISITOR_LEADS;
	return events.flatMap((event) => {
		const next = follow(device, following, event);
		following = next.following;
		return next.action ?? [];
	});
}

describe("following the other device", () => {
	const reports = (events: readonly FollowingEvent[]) =>
		actionsOn("iphone", events).flatMap((action) => (action.kind === "report" ? action.href : []));

	it.each<[string, FollowingEvent[], Href[]]>([
		[
			"reports where the visitor goes",
			[
				{ kind: "arrived", href: "/playlists/1" },
				{ kind: "arrived", href: "/playlists/2" },
			],
			["/playlists/1", "/playlists/2"],
		],
		[
			"does not report a page it followed to",
			[
				{ kind: "followed", href: "/remote" },
				{ kind: "arrived", href: "/remote" },
			],
			[],
		],
		[
			"does not report where that page leads by itself",
			[
				{ kind: "followed", href: "/usb" },
				{ kind: "arrived", href: "/usb" },
				{ kind: "arrived", href: "/usb?mount=%2FVolumes%2FDJ" },
			],
			[],
		],
		[
			"does not report a redirect that comes in place of the page",
			[
				{ kind: "followed", href: "/export/1" },
				{ kind: "arrived", href: "/remote" },
			],
			[],
		],
		[
			"does not report the page when the visitor presses something on the way to it",
			[
				{ kind: "followed", href: "/metadata" },
				{ kind: "touched" },
				{ kind: "arrived", href: "/metadata" },
			],
			[],
		],
		[
			"reports the visitor's next step once they touch it",
			[
				{ kind: "followed", href: "/metadata" },
				{ kind: "arrived", href: "/metadata" },
				{ kind: "touched" },
				{ kind: "arrived", href: "/" },
			],
			["/"],
		],
		[
			"reports a step taken in place of the page followed to, and that page when gone to later",
			[
				{ kind: "followed", href: "/metadata" },
				{ kind: "touched" },
				{ kind: "arrived", href: "/playlists/1" },
				{ kind: "arrived", href: "/metadata" },
			],
			["/playlists/1", "/metadata"],
		],
		[
			"goes on following when the other device moves twice in a row",
			[
				{ kind: "followed", href: "/playlists/1" },
				{ kind: "followed", href: "/playlists/2" },
				{ kind: "arrived", href: "/playlists/1" },
				{ kind: "touched" },
				{ kind: "arrived", href: "/playlists/2" },
			],
			[],
		],
		[
			"does not report the pages a chapter opens here",
			[
				{ kind: "chapterHere", chapter: "listen" },
				{ kind: "arrived", href: "/playlists/1" },
				{ kind: "touched" },
				{ kind: "arrived", href: "/playlists/2" },
			],
			[],
		],
		[
			"does not report a step taken while the other device is in a chapter",
			[
				{ kind: "chapterBeside", chapter: "import" },
				{ kind: "touched" },
				{ kind: "arrived", href: "/playlists/1" },
			],
			[],
		],
		[
			"reports again once no chapter goes on",
			[
				{ kind: "chapterHere", chapter: "organise" },
				{ kind: "chapterBeside", chapter: "organise" },
				{ kind: "arrived", href: "/playlists/1" },
				{ kind: "chapterHere", chapter: null },
				{ kind: "chapterBeside", chapter: null },
				{ kind: "arrived", href: "/playlists/2" },
			],
			["/playlists/2"],
		],
	])("%s", (_name, events, expected) => {
		expect(reports(events)).toEqual(expected);
	});

	it.each<[string, FollowingEvent[], Href[]]>([
		["with no chapter going on", [], ["/playlists/2"]],
		["not in a chapter here", [{ kind: "chapterHere", chapter: "listen" }], []],
		["not while the other is in one", [{ kind: "chapterBeside", chapter: "import" }], []],
		[
			"again after it",
			[
				{ kind: "chapterBeside", chapter: "import" },
				{ kind: "chapterBeside", chapter: null },
			],
			["/playlists/2"],
		],
	])("goes to the other device's page %s", (_name, before, expected) => {
		const actions = actionsOn("iphone", [...before, { kind: "followed", href: "/playlists/2" }]);
		expect(actions).toEqual(expected.map((href) => ({ kind: "goTo", href })));
	});

	it("never answers a follow with a report, so two devices settle after one step", () => {
		const devices = { computer: VISITOR_LEADS, iphone: VISITOR_LEADS };
		const moves: [keyof typeof devices, Href][] = [["computer", "/playlists/2"]];
		let steps = 0;
		for (let move = moves.shift(); move !== undefined; move = moves.shift()) {
			steps += 1;
			const [device, href] = move;
			const arrived = follow(device, devices[device], { kind: "arrived", href });
			devices[device] = arrived.following;
			const other = device === "computer" ? "iphone" : "computer";
			const page = arrived.action?.kind === "report" ? pageOn(other, arrived.action.href) : null;
			if (page !== null) {
				devices[other] = follow(other, devices[other], { kind: "followed", href: page }).following;
				moves.push([other, page]);
			}
		}
		expect(steps).toBe(2);
	});
});

describe("a chapter on both devices", () => {
	const start = (chapter: ChapterId): FollowingAction => ({ kind: "startChapter", chapter });
	const leave: FollowingAction = { kind: "leaveChapter" };

	it.each<[string, FakeDevice, FollowingEvent[], FollowingAction[]]>([
		[
			"starts on the phone when the computer starts it",
			"iphone",
			[{ kind: "chapterBeside", chapter: "organise" }],
			[start("organise")],
		],
		[
			"starts on the computer when the phone starts it",
			"computer",
			[{ kind: "chapterBeside", chapter: "share" }],
			[start("share")],
		],
		[
			"leaves the phone alone when only a computer has it",
			"iphone",
			[
				{ kind: "chapterBeside", chapter: "import" },
				{ kind: "chapterBeside", chapter: null },
			],
			[],
		],
		[
			"leaves the computer alone when only a phone has it",
			"computer",
			[{ kind: "chapterBeside", chapter: "listen" }],
			[],
		],
		[
			"is not started again on the device that started it",
			"iphone",
			[
				{ kind: "chapterHere", chapter: "export" },
				{ kind: "chapterBeside", chapter: "export" },
			],
			[],
		],
		[
			"goes on to the next one with the other device",
			"iphone",
			[
				{ kind: "chapterHere", chapter: "organise" },
				{ kind: "chapterBeside", chapter: "organise" },
				{ kind: "chapterBeside", chapter: "quickTag" },
			],
			[start("quickTag")],
		],
		[
			"ends when the other goes on to one this device does not have",
			"iphone",
			[
				{ kind: "chapterHere", chapter: "organise" },
				{ kind: "chapterBeside", chapter: "organise" },
				{ kind: "chapterBeside", chapter: "analyse" },
			],
			[leave],
		],
		[
			"is left when the other device leaves it",
			"computer",
			[
				{ kind: "chapterHere", chapter: "share" },
				{ kind: "chapterBeside", chapter: "share" },
				{ kind: "chapterBeside", chapter: null },
			],
			[leave],
		],
		[
			"waits for a device that has yet to load",
			"iphone",
			[
				{ kind: "chapterHere", chapter: "organise" },
				{ kind: "chapterBeside", chapter: null },
			],
			[],
		],
	])("%s", (_name, device, events, expected) => {
		expect(actionsOn(device, events)).toEqual(expected);
	});
});

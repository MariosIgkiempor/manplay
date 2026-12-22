import { type PhoneTab, tabWithRoot } from "#/lib/phone-tabs.ts";
import type { ChapterId } from "#/lib/tutorial.ts";
import { chapterIn, TUTORIALS } from "#/lib/tutorials.ts";
import { DEVICE_PARAMETER } from "./demo-frames.ts";
import type { FakeDevice } from "./fake-backend.ts";

/** A page's address in the app, with its search. */
export type Href = string;

/** Pages only a computer has (`ComputerOnly`), with everything under them. */
const COMPUTER_PAGES = ["/backups", "/files", "/import", "/perform", "/rekordbox"] as const;

/**
 * What a computer shows for each tab of a phone: the tabs' own pages stand in for its sidebar and
 * status bar, so it has a page like the library's or the Remote Library's, or none.
 */
const COMPUTER_PAGE_OF_TAB = {
	library: "/",
	playlists: null,
	tags: null,
	sync: "/remote",
	more: null,
} as const satisfies Record<PhoneTab, Href | null>;

/** A folder of smart playlists, which a computer opens in its sidebar. */
const PHONE_FOLDER_PAGES = "/smart/folder";

/** `href` without what only says which device the demo was opened as. */
function parse(href: Href): { path: string; search: string } {
	const { pathname, searchParams } = new URL(href, "http://demo");
	searchParams.delete(DEVICE_PARAMETER);
	const search = searchParams.toString();
	return { path: pathname.replace(/(.)\/$/, "$1"), search: search === "" ? "" : `?${search}` };
}

export function sameAddress(a: Href, b: Href): boolean {
	const [first, second] = [parse(a), parse(b)];
	return first.path === second.path && first.search === second.search;
}

const isAtOrUnder = (path: string, page: string) => path === page || path.startsWith(`${page}/`);

/** The page `device` shows when the other one goes to `href`; null when it has none for it. */
export function pageOn(device: FakeDevice, href: Href): Href | null {
	const { path, search } = parse(href);
	if (device === "computer") {
		const tab = tabWithRoot(path);
		if (tab !== null) {
			return COMPUTER_PAGE_OF_TAB[tab];
		}
		return isAtOrUnder(path, PHONE_FOLDER_PAGES) ? null : path + search;
	}
	if (COMPUTER_PAGES.some((page) => isAtOrUnder(path, page))) {
		return null;
	}
	// A phone picks its own drive, so the one a computer has open is not there to be shown.
	return path === "/usb" ? path : path + search;
}

/**
 * Who moves this device now. Following the other one lasts until the visitor touches this one, so
 * neither the page followed to nor wherever it leads by itself is taken for the visitor's own
 * step: reported, that would send the two devices after each other.
 *
 * While the tutorial has a chapter going on either device, no page is followed or reported: each
 * device's steps open its own pages. The chapter itself is what is followed then.
 */
export interface Following {
	leader: "visitor" | "otherDevice";
	/** The page followed to, until the router has it. */
	heading: Href | null;
	chapters: { here: ChapterId | null; beside: ChapterId | null };
}

export const VISITOR_LEADS: Following = {
	leader: "visitor",
	heading: null,
	chapters: { here: null, beside: null },
};

export type FollowingEvent =
	/** The other device went to a page, which is this one here. */
	| { kind: "followed"; href: Href }
	/** The visitor pressed something on this device. */
	| { kind: "touched" }
	/** The router has shown a page. */
	| { kind: "arrived"; href: Href }
	/** A chapter starts or is left on this device. */
	| { kind: "chapterHere"; chapter: ChapterId | null }
	/** The chapter going on on the other device, told again whenever this one has loaded. */
	| { kind: "chapterBeside"; chapter: ChapterId | null };

/** What this device has to do about an event. */
export type FollowingAction =
	/** The visitor's own step, for the other device to follow. */
	| { kind: "report"; href: Href }
	| { kind: "goTo"; href: Href }
	| { kind: "startChapter"; chapter: ChapterId }
	| { kind: "leaveChapter" };

export interface Followed {
	following: Following;
	action: FollowingAction | null;
}

/**
 * What the chapter beside asks of `device`: to start it too, or, when it is one `device` does not
 * have or the chapter both were in has been left, to leave its own.
 */
function joinChapter(
	device: FakeDevice,
	{ here, beside: before }: Following["chapters"],
	beside: ChapterId | null,
): FollowingAction | null {
	if (beside === before || beside === here) {
		return null;
	}
	if (beside !== null && chapterIn(TUTORIALS[device === "iphone" ? "phone" : "computer"], beside)) {
		return { kind: "startChapter", chapter: beside };
	}
	const over = beside !== null || before === here;
	return here !== null && over ? { kind: "leaveChapter" } : null;
}

/** `following` on `device` after `event`, and what `device` does about it. */
export function follow(device: FakeDevice, following: Following, event: FollowingEvent): Followed {
	const { chapters } = following;
	const inChapter = chapters.here !== null || chapters.beside !== null;
	switch (event.kind) {
		case "followed":
			return inChapter
				? { following, action: null }
				: {
						following: { ...following, leader: "otherDevice", heading: event.href },
						action: { kind: "goTo", href: event.href },
					};
		case "touched":
			return { following: { ...following, leader: "visitor" }, action: null };
		case "arrived": {
			const asked = following.heading !== null && sameAddress(following.heading, event.href);
			const led = following.leader === "visitor";
			return {
				following: { ...following, heading: asked || led ? null : following.heading },
				action: led && !asked && !inChapter ? { kind: "report", href: event.href } : null,
			};
		}
		case "chapterHere":
			return {
				following: { ...following, chapters: { ...chapters, here: event.chapter } },
				action: null,
			};
		case "chapterBeside":
			return {
				following: { ...following, chapters: { ...chapters, beside: event.chapter } },
				action: joinChapter(device, chapters, event.chapter),
			};
	}
}

import type { DetailView } from "#/context/detail-context.ts";
import { detailViewKey } from "#/lib/detail-views.ts";
import { PHONE_TABS, type PhoneTab, phoneTabOf, tabWithRoot } from "#/lib/phone-tabs.ts";
import { PAGE_PART, type ScreenPart } from "#/lib/screen-memory.ts";

/**
 * Where the phone is: every tab keeps its own stack of screens, and only the shown tab's changes.
 * A page comes from the router; details (a song, an album, a review) are pushed over the page they
 * were opened from and go with it. The router says which page was committed (`arrive`), the detail
 * panel what it shows (`showDetails`), and these say how the screens move. No DOM here: the
 * `PhoneNavigator` draws the moves.
 */

/** Tells one screen on a stack from another, also two of the same page. */
export type ScreenId = number;
type Pixels = number;
/** A page's address in the app, with its search. */
type Href = string;

interface Screen {
	id: ScreenId;
	/** What its header said when it was last left; null until then. */
	title: string | null;
	/** How far down it was when it was last left. */
	scrollTop: Pixels;
}

export interface DetailScreen extends Screen {
	view: DetailView;
}

export interface PageScreen extends Screen {
	href: Href;
	/** The details pushed over it, the deepest last. */
	details: readonly DetailScreen[];
}

/** A tab's own page, then what was pushed over it. */
type TabStack = readonly [PageScreen, ...PageScreen[]];

export interface PhoneStacks {
	tab: PhoneTab;
	tabs: Readonly<Record<PhoneTab, TabStack>>;
	nextId: ScreenId;
}

/** How the screen on top gives way to the next: `none` is at once. */
export type Move = "push" | "pop" | "none";

export interface Change {
	stacks: PhoneStacks;
	move: Move;
}

/** A page the router has committed. */
export interface Arrival {
	href: Href;
	/** The screen it was asked for as, going back or to a tab; null for a link. */
	screen: ScreenId | null;
	/** It takes the last page's place rather than following it (a renamed tag). */
	replaces: boolean;
	/**
	 * It opens in the tab it is listed under, over that tab's own page, rather than over the page
	 * in view: no press on that page asked for it, but the tutorial or the page around the demo.
	 */
	inOwnTab?: boolean;
}

/** What a screen's header said and how far down it was, as it is left. */
export interface Left {
	/** Null when its header had no title to read, e.g. while it is being renamed. */
	title: string | null;
	scrollTop: Pixels;
}

const pathOf = (href: Href): string => href.replace(/[?#].*$/, "").replace(/(.)\/$/, "$1");
const searchOf = (href: Href): string => href.match(/\?[^#]*/)?.[0] ?? "";
const sameAddress = (a: Href, b: Href): boolean =>
	pathOf(a) === pathOf(b) && searchOf(a) === searchOf(b);

const newPage = (id: ScreenId, href: Href): PageScreen => ({
	id,
	title: null,
	scrollTop: 0,
	href,
	details: [],
});

const bare = (page: PageScreen): PageScreen => ({ ...page, details: [] });

/** The last of a stack that is never empty. */
const lastOf = (stack: TabStack): PageScreen => stack.at(-1) ?? stack[0];

const withStack = (stacks: PhoneStacks, tab: PhoneTab, stack: TabStack): PhoneStacks => ({
	...stacks,
	tab,
	tabs: { ...stacks.tabs, [tab]: stack },
});

/** `stack` with its top page changed. */
const withTop = (stack: TabStack, change: (page: PageScreen) => PageScreen): TabStack => {
	const [root, ...rest] = stack;
	const last = rest.pop();
	return last === undefined ? [change(root)] : [root, ...rest, change(last)];
};

const changeTop = (stacks: PhoneStacks, change: (page: PageScreen) => PageScreen): PhoneStacks =>
	withStack(stacks, stacks.tab, withTop(stacks.tabs[stacks.tab], change));

/** The stacks of an app that opens on `href`: each tab at its own page, and `href` over its tab's. */
export function startStacks(href: Href): PhoneStacks {
	const tabs = {
		library: [newPage(1, PHONE_TABS.library.to)],
		playlists: [newPage(2, PHONE_TABS.playlists.to)],
		tags: [newPage(3, PHONE_TABS.tags.to)],
		sync: [newPage(4, PHONE_TABS.sync.to)],
		more: [newPage(5, PHONE_TABS.more.to)],
	} satisfies Record<PhoneTab, TabStack>;
	const stacks: PhoneStacks = { tab: phoneTabOf(pathOf(href)), tabs, nextId: 6 };
	return arrive(stacks, { href, screen: null, replaces: false }).stacks;
}

export const topPage = (stacks: PhoneStacks): PageScreen => lastOf(stacks.tabs[stacks.tab]);

/** The screen in view: the deepest details over the top page, or the page itself. */
export function topScreen(stacks: PhoneStacks): PageScreen | DetailScreen {
	const page = topPage(stacks);
	return page.details.at(-1) ?? page;
}

/** The screen on top of a page: its deepest details, or itself. */
const shownOn = (page: PageScreen): Screen => page.details.at(-1) ?? page;

/** The page under `id` in its tab's stack, or null for a tab's own page. */
export function pageUnder(stacks: PhoneStacks, id: ScreenId): PageScreen | null {
	for (const stack of Object.values(stacks.tabs)) {
		const at = stack.findIndex((page) => page.id === id);
		if (at !== -1) {
			return stack[at - 1] ?? null;
		}
	}
	return null;
}

/** The screen going back shows, or null at a tab's own page. */
export function screenBehind(stacks: PhoneStacks): Screen | null {
	const page = topPage(stacks);
	if (page.details.length > 0) {
		return page.details.at(-2) ?? page;
	}
	const under = pageUnder(stacks, page.id);
	return under && shownOn(under);
}

/** Goes to a screen already on a stack: back in this tab, or over to the tab it is in. */
function goTo(stacks: PhoneStacks, tab: PhoneTab, index: number): Change {
	const [root, ...rest] = stacks.tabs[tab];
	const pops = tab === stacks.tab && index < rest.length;
	return {
		stacks: withStack(stacks, tab, [root, ...rest.slice(0, index)]),
		move: pops ? "pop" : "none",
	};
}

function findPage(stacks: PhoneStacks, id: ScreenId): { tab: PhoneTab; index: number } | null {
	for (const tab of Object.keys(stacks.tabs) as PhoneTab[]) {
		const index = stacks.tabs[tab].findIndex((page) => page.id === id);
		if (index !== -1) {
			return { tab, index };
		}
	}
	return null;
}

/** Opens `href` in the tab it is listed under, in place of what was over that tab's own page. */
function openInOwnTab(stacks: PhoneStacks, href: Href): Change {
	const tab = phoneTabOf(pathOf(href));
	const there = goTo(stacks, tab, 0);
	const opened = arrive(there.stacks, { href, screen: null, replaces: false });
	if (tab !== stacks.tab) {
		return { stacks: opened.stacks, move: "none" };
	}
	// One page in place of another does not move; the way in from the tab's page and back out does.
	if (opened.move === "push") {
		return { stacks: opened.stacks, move: there.move === "pop" ? "none" : "push" };
	}
	return { stacks: opened.stacks, move: there.move };
}

/** The router committed a page: where that leaves the stacks, and how the screen moves. */
export function arrive(
	stacks: PhoneStacks,
	{ href, screen, replaces, inOwnTab = false }: Arrival,
): Change {
	if (inOwnTab) {
		return openInOwnTab(stacks, href);
	}
	const known = screen === null ? null : findPage(stacks, screen);
	if (known) {
		return goTo(stacks, known.tab, known.index);
	}
	const path = pathOf(href);
	const top = topPage(stacks);
	const stack = stacks.tabs[stacks.tab];
	const under = stack.at(-2);
	if (!sameAddress(href, top.href) && under && sameAddress(href, under.href)) {
		return goTo(stacks, stacks.tab, stack.length - 2);
	}
	// A tab or a filter of the same page replaces it: the same screen, changed. A page to go back
	// from (a section of Settings) has the same path too, and is pushed.
	if (sameAddress(href, top.href) || (replaces && path === pathOf(top.href))) {
		return { stacks: changeTop(stacks, (last) => ({ ...last, href })), move: "none" };
	}
	const root = tabWithRoot(path);
	if (root !== null) {
		const there = goTo(stacks, root, 0);
		return {
			stacks: changeTop(there.stacks, (last) => ({ ...bare(last), href })),
			move: there.move,
		};
	}
	const page = newPage(stacks.nextId, href);
	const next = { ...stacks, nextId: stacks.nextId + 1 };
	if (replaces && stack.length > 1) {
		return { stacks: changeTop(next, () => page), move: "none" };
	}
	return { stacks: withStack(next, stacks.tab, [...stack, page]), move: "push" };
}

/** Whether two lists of details show the same things. */
export function sameDetails(a: readonly DetailView[], b: readonly DetailView[]): boolean {
	return a.length === b.length && a.every((view, i) => b[i] && sameView(view, b[i]));
}

const sameView = (a: DetailView, b: DetailView) => detailViewKey(a) === detailViewKey(b);

/** How details going from `before` to `after` move: deeper, back out, or to something else. */
function detailMove(before: readonly DetailView[], after: readonly DetailView[]): Move {
	const shared = Math.min(before.length, after.length);
	if (
		before.length === after.length ||
		!sameDetails(before.slice(0, shared), after.slice(0, shared))
	) {
		return "none";
	}
	return after.length > before.length ? "push" : "pop";
}

/** The details over the top page are now `views`. Those that stay keep their title and scroll. */
export function showDetails(stacks: PhoneStacks, views: readonly DetailView[]): Change {
	const before = topPage(stacks).details;
	let { nextId } = stacks;
	const details = views.map((view, i): DetailScreen => {
		const was = before[i];
		if (was && sameView(was.view, view)) {
			return { ...was, view };
		}
		nextId += 1;
		return { id: nextId - 1, title: null, scrollTop: 0, view };
	});
	return {
		stacks: changeTop({ ...stacks, nextId }, (page) => ({ ...page, details })),
		move: detailMove(
			before.map((screen) => screen.view),
			views,
		),
	};
}

const leave = <S extends Screen>(screen: S, left: Left): S => ({
	...screen,
	title: left.title ?? screen.title,
	scrollTop: left.scrollTop,
});

/** Keeps how the top page, and the details over it when there are some, were left. */
export function remember(stacks: PhoneStacks, page: Left, detail: Left | null): PhoneStacks {
	return changeTop(stacks, (top) => ({
		...leave(top, page),
		details: top.details.map((screen, i) =>
			detail && i === top.details.length - 1 ? leave(screen, detail) : screen,
		),
	}));
}

/** The shown tab's own page without the details over it, for going all the way back. */
export function clearRoot(stacks: PhoneStacks): PhoneStacks {
	const [root, ...rest] = stacks.tabs[stacks.tab];
	return rest.length === 0 ? stacks : withStack(stacks, stacks.tab, [bare(root), ...rest]);
}

/** What the bars say: the tab that is lit, and where the page and the details over it go back to. */
export interface Place {
	tab: PhoneTab;
	page: ScreenId;
	/** The details over the page that are in view. */
	detail: ScreenId | null;
	/** Null on a tab's own page. */
	pageBack: string | null;
	/** Null while no details are over the page. */
	detailBack: string | null;
}

export function placeOf(stacks: PhoneStacks): Place {
	const page = topPage(stacks);
	const under = pageUnder(stacks, page.id);
	const ownName = PHONE_TABS[stacks.tab].label;
	// A page that was never shown has no title yet; only a tab's own page can be that.
	const nameOf = (screen: Screen) => screen.title ?? ownName;
	return {
		tab: stacks.tab,
		page: page.id,
		detail: page.details.at(-1)?.id ?? null,
		pageBack: under && nameOf(shownOn(under)),
		detailBack: page.details.length === 0 ? null : nameOf(page.details.at(-2) ?? page),
	};
}

/** Every screen still on a stack. */
export function screenIds(stacks: PhoneStacks): ReadonlySet<ScreenId> {
	return new Set(
		Object.values(stacks.tabs).flatMap((stack) =>
			stack.flatMap((page) => [page.id, ...page.details.map((screen) => screen.id)]),
		),
	);
}

/** The page and the details over it that each page on a stack still has, by `detailViewKey`. */
export function screenParts(stacks: PhoneStacks): ReadonlyMap<ScreenId, ReadonlySet<ScreenPart>> {
	return new Map(
		Object.values(stacks.tabs).flatMap((stack) =>
			stack.map((page) => [
				page.id,
				new Set([PAGE_PART, ...page.details.map((screen) => detailViewKey(screen.view))]),
			]),
		),
	);
}

import type { useRouter } from "@tanstack/react-router";
import type { DetailApi, DetailView } from "#/context/detail-context.ts";
import { largeTitleIn, restingTop } from "#/lib/large-title.ts";
import { reducedMotion } from "#/lib/motion.ts";
import {
	type Arrival,
	arrive,
	type Change,
	clearRoot,
	type Left,
	type Move,
	type PageScreen,
	type PhoneStacks,
	type Place,
	pageUnder,
	placeOf,
	remember,
	type ScreenId,
	sameDetails,
	screenBehind,
	screenIds,
	screenParts,
	showDetails,
	startStacks,
	topPage,
} from "#/lib/phone-stacks.ts";
import type { PhoneTab } from "#/lib/phone-tabs.ts";
import { PushStage } from "#/lib/push-stage.ts";
import { PAGE_PART, ScreenMemory, type ScreenNotes } from "#/lib/screen-memory.ts";
import { type Picture, pictureOf } from "#/lib/screen-picture.ts";

type Router = ReturnType<typeof useRouter>;
type RouterLocation = Router["latestLocation"];
type Pixels = number;

/** On the part of a screen or a sheet that scrolls. */
export const SCREEN_SCROLLER_ATTRIBUTE = "data-phone-scroller";

/** How long a screen may take to fill, and is kept where it was meanwhile. */
const FILL_MS = 3000;

const scrollerOf = (screen: HTMLElement) =>
	screen.querySelector<HTMLElement>(`[${SCREEN_SCROLLER_ATTRIBUTE}]`);

/** The plugin's word for a tap on the status bar (`StatusBarTap.swift`). */
export const STATUS_BAR_TAP = "phone-status-bar-tap";

/**
 * Takes what is in front (a sheet, the full player's list, details or the page) to its top.
 * Whatever is covered is inert, and what covers it is drawn after it.
 */
export function scrollFrontToTop() {
	[...document.querySelectorAll(`[${SCREEN_SCROLLER_ATTRIBUTE}]`)]
		.filter((scroller) => scroller.closest("[inert]") === null)
		.at(-1)
		?.scrollTo({ top: 0, behavior: reducedMotion() ? "instant" : "smooth" });
}

/** How `screen` is being left: what its header says, and how far down it is. */
function leftAt(screen: HTMLElement): Left {
	const scroller = scrollerOf(screen);
	const title = scroller && largeTitleIn(scroller);
	return {
		title: title?.textContent.trim() ?? null,
		// One left while a flick carried it is found where it would have come to rest.
		scrollTop: scroller ? restingTop(scroller) : 0,
	};
}

/**
 * Ends a flick `scroller` is still carried on by, which iOS would go on applying to the screen it
 * now holds, whatever is put there. Only a scroller that cannot scroll lets go of it, and only once
 * that has been drawn.
 */
function stopCoasting(scroller: HTMLElement) {
	scroller.style.overflowY = "hidden";
	requestAnimationFrame(() =>
		requestAnimationFrame(() => scroller.style.removeProperty("overflow-y")),
	);
}

/**
 * Puts `scroller` at `top`, and again as its page fills (details bring their header a moment after
 * the rest, a list is still being read), until a finger lands on it.
 */
function scrollBackTo(scroller: HTMLElement, top: Pixels): () => void {
	stopCoasting(scroller);
	const put = () => {
		scroller.scrollTop = top;
	};
	put();
	if (top === 0) {
		return () => undefined;
	}
	const stop = () => {
		filling.disconnect();
		clearTimeout(timer);
		scroller.removeEventListener("touchstart", stop);
	};
	const filling = new ResizeObserver(put);
	for (const part of scroller.children) {
		filling.observe(part);
	}
	const timer = setTimeout(stop, FILL_MS);
	scroller.addEventListener("touchstart", stop, { passive: true });
	return stop;
}

/** A change on its way to the page: how it moves, and the screen it leaves. */
interface Leaving {
	change: Change;
	/** Null when the screen left stays drawn under the next one. */
	picture: Picture | null;
	/** A finger has already taken it away. */
	pulled: boolean;
}

/**
 * Moves the phone between screens (`phone-stacks.ts` has where it is). It hears of every page the
 * router commits and every change of details just before and just after it reaches the page
 * (`leave`, `arrive`): before, it keeps how the screen was left and a picture of it; after, it
 * puts the next one where it was left and moves the two past each other.
 */
export class PhoneNavigator {
	readonly #router: Router;
	readonly #pushes = new PushStage(() => this.stage);
	readonly #listeners = new Set<() => void>();
	/** How each screen that is under another looked, for pulling that one back off it. */
	readonly #pictures = new Map<ScreenId, Picture>();
	/** What each screen keeps of how it was left, such as its search. */
	readonly #memory = new ScreenMemory();
	#stacks: PhoneStacks;
	#place: Place;
	/** The page the router has put in its state; drawn by the commit that follows. */
	#committed: RouterLocation;
	#drawn: RouterLocation;
	#views: readonly DetailView[] = [];
	#drawnPage: ScreenId;
	#drawnDetail: ScreenId | null = null;
	#leaving: Leaving | null = null;
	/** Waits for the details that go with a page, which come in a commit of their own. */
	#waiting: Leaving | null = null;
	/** The page asked of the router and not committed yet, so a second press goes on from it. */
	#heading: { tab: PhoneTab; page: PageScreen } | null = null;
	#pulling = false;
	#stopFilling: Partial<Record<"page" | "details", () => void>> = {};

	/** The elements the screens are drawn in, and the details; set as the frame renders. */
	stage: HTMLElement | null = null;
	page: HTMLElement | null = null;
	details: HTMLElement | null = null;
	detail: DetailApi | null = null;

	constructor(router: Router) {
		this.#router = router;
		this.#committed = router.latestLocation;
		this.#drawn = router.latestLocation;
		this.#stacks = startStacks(router.latestLocation.href);
		this.#place = placeOf(this.#stacks);
		this.#drawnPage = topPage(this.#stacks).id;
	}

	/** Follows the router; returns how to stop. */
	readonly follow = () =>
		this.#router.subscribe("onBeforeRouteMount", ({ toLocation }) => {
			this.#committed = toLocation;
		});

	readonly subscribe = (listener: () => void) => {
		this.#listeners.add(listener);
		return () => void this.#listeners.delete(listener);
	};

	readonly place = () => this.#place;

	/**
	 * The notes of the page being drawn. A page is drawn before the change that brings it reaches
	 * the stacks, so this says where that change will leave them.
	 */
	readonly pageNotes = (): ScreenNotes => {
		const arrival = this.#nextArrival();
		const stacks = arrival ? arrive(this.#stacks, arrival).stacks : this.#stacks;
		return this.#memory.notesOf(topPage(stacks).id, PAGE_PART);
	};

	/** The notes of the details `key` over the page in view. */
	readonly detailNotes = (key: string): ScreenNotes =>
		this.#memory.notesOf(topPage(this.#stacks).id, key);

	/** The router's newly committed page, unless it has been drawn already. */
	#nextArrival(): Arrival | null {
		const from = this.#drawn;
		const to = this.#committed;
		if (to === from) {
			return null;
		}
		return {
			href: to.href,
			screen: to.state.phoneScreen ?? null,
			inOwnTab: to.state.phoneOwnTab ?? false,
			// A replaced entry keeps its place in the history.
			replaces: to.state.__TSR_index === from.state.__TSR_index,
		};
	}

	/** The details or the page are about to change in the page; everything is still as it was. */
	leave(views: readonly DetailView[]) {
		const arrival = this.#nextArrival();
		this.#drawn = this.#committed;
		const before = this.#stacks;
		const kept = this.#keepAsLeft();
		let change: Change = { stacks: kept, move: "none" };
		if (arrival) {
			change = arrive(kept, arrival);
			this.#heading = null;
		} else if (views !== this.#views) {
			change = showDetails(kept, views);
		}
		const top = topPage(change.stacks);
		const samePage = top.id === topPage(before).id;
		if (
			samePage &&
			sameDetails(
				top.details.map((d) => d.view),
				this.#views,
			)
		) {
			this.#leaving = { change, picture: null, pulled: false };
			return;
		}
		const pulled = this.#pushes.settle();
		// Details go over a page that stays; every other screen gives its place to the next one.
		const stays = samePage && this.details === null;
		const screen = this.details ?? this.page;
		const picture = change.move === "none" || stays || !screen ? null : pictureOf(screen);
		if (picture && change.move === "push") {
			this.#pictures.set(this.#drawnDetail ?? this.#drawnPage, picture);
		}
		this.#leaving = { change, picture, pulled };
	}

	/** The stacks with how the screens that are drawn were left. */
	#keepAsLeft(): PhoneStacks {
		const { page, details } = this;
		const top = topPage(this.#stacks);
		if (!page || top.id !== this.#drawnPage) {
			return this.#stacks;
		}
		const ownDetails = details && top.details.at(-1)?.id === this.#drawnDetail;
		return remember(this.#stacks, leftAt(page), ownDetails ? leftAt(details) : null);
	}

	/** The change has reached the page, which has not been painted yet. */
	arrive(views: readonly DetailView[]) {
		const leaving = this.#leaving;
		if (!leaving) {
			return;
		}
		this.#leaving = null;
		this.#views = views;
		this.#stacks = leaving.change.stacks;
		const page = topPage(this.#stacks);
		const wanted = page.details.map((screen) => screen.view);
		const complete = sameDetails(views, wanted);
		this.#scrollAsLeft(complete);
		this.#publish();
		if (!complete) {
			this.#waiting = leaving;
			// They come before the next paint, unless unsaved changes hold them up: too late to move.
			setTimeout(() => {
				this.#waiting = null;
			});
			this.detail?.restore(wanted);
			return;
		}
		const { change, picture, pulled } = this.#waiting ?? leaving;
		this.#waiting = null;
		if (!pulled) {
			this.#draw(change.move, picture);
		}
	}

	/**
	 * Puts a screen that has just been drawn where it was left; a new one starts at its top. The
	 * page's details are only drawn once `withDetails`: a tab's come in a commit after its page.
	 */
	#scrollAsLeft(withDetails: boolean) {
		const page = topPage(this.#stacks);
		const detail = withDetails ? (page.details.at(-1) ?? null) : null;
		const put = (which: "page" | "details", top: Pixels) => {
			const scroller = this[which] && scrollerOf(this[which]);
			this.#stopFilling[which]?.();
			if (scroller) {
				this.#stopFilling[which] = scrollBackTo(scroller, top);
			}
		};
		if (page.id !== this.#drawnPage) {
			this.#drawnPage = page.id;
			put("page", page.scrollTop);
		}
		if (detail && detail.id !== this.#drawnDetail) {
			put("details", detail.scrollTop);
		}
		this.#drawnDetail = detail?.id ?? null;
	}

	#publish() {
		const alive = screenIds(this.#stacks);
		for (const id of this.#pictures.keys()) {
			if (!alive.has(id)) {
				this.#pictures.delete(id);
			}
		}
		this.#memory.keepOnly(screenParts(this.#stacks));
		this.#place = placeOf(this.#stacks);
		for (const listener of this.#listeners) {
			listener();
		}
	}

	#draw(move: Move, picture: Picture | null) {
		const screen = this.details ?? this.page;
		if (screen && move === "push") {
			this.#pushes.push(screen, picture ?? this.page);
		} else if (screen && picture && move === "pop") {
			this.#pushes.pop(picture, screen);
		}
	}

	#goTo(tab: PhoneTab, page: PageScreen): Promise<void> {
		const heading = { tab, page };
		this.#heading = heading;
		return this.#router
			.navigate({ href: page.href, replace: true, state: { phoneScreen: page.id } })
			.finally(() => {
				if (this.#heading === heading) {
					this.#heading = null;
				}
			});
	}

	/** Back to the screen the nav bar names. */
	readonly back = () => {
		if (this.#views.length > 1) {
			this.detail?.back();
		} else if (this.#views.length === 1) {
			this.detail?.close();
		} else {
			const { tab, page } = this.#heading ?? {
				tab: this.#stacks.tab,
				page: topPage(this.#stacks),
			};
			const under = pageUnder(this.#stacks, page.id);
			if (under) {
				void this.#goTo(tab, under);
			}
		}
	};

	/** Leaves the page for good: what it showed was deleted. */
	readonly leavePage = (): Promise<void> => {
		const under = pageUnder(this.#stacks, topPage(this.#stacks).id);
		return under ? this.#goTo(this.#stacks.tab, under) : Promise.resolve();
	};

	/**
	 * A tab was pressed: another one shows where it was left. The one already shown goes back to
	 * its own page, or scrolls that to its top.
	 */
	readonly pressTab = (tab: PhoneTab) => {
		const stacks = this.#stacks;
		if (this.#heading?.tab === tab) {
			return;
		}
		if (tab !== stacks.tab || this.#heading) {
			void this.#goTo(tab, topPage({ ...stacks, tab }));
		} else if (stacks.tabs[tab].length > 1) {
			this.#stacks = clearRoot(stacks);
			void this.#goTo(tab, stacks.tabs[tab][0]);
		} else if (this.#views.length > 0) {
			this.detail?.close();
		} else {
			scrollFrontToTop();
		}
	};

	/** A finger has pulled the screen this far from the left edge. */
	readonly pull = (by: Pixels) => {
		if (!this.#pulling) {
			const screen = this.details ?? this.page;
			const behind = screenBehind(this.#stacks);
			if (!(screen && behind)) {
				return;
			}
			this.#pulling = true;
			const live = this.#views.length === 1 ? this.page : null;
			this.#pushes.grab(screen, live ?? this.#pictures.get(behind.id) ?? null);
		}
		this.#pushes.pullTo(by);
	};

	readonly letGo = (farEnough: boolean) => {
		if (this.#pulling) {
			this.#pulling = false;
			if (farEnough) {
				this.#pushes.takeAway(this.back);
			} else {
				this.#pushes.putBack();
			}
		}
	};
}

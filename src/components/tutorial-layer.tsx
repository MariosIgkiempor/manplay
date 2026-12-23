import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useRouterState } from "@tanstack/react-router";
import {
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { ChapterDone, FINGER_SIZED } from "#/components/tutorial-chapter-done.tsx";
import { Button } from "#/components/ui/button.tsx";
import { usePlayer } from "#/context/player-context.ts";
import { startTutorialChapter } from "#/lib/api.ts";
import { jump } from "#/lib/celebrate-motion.ts";
import { useDragPayload } from "#/lib/drag-drop.ts";
import { popLanded } from "#/lib/drop-motion.ts";
import { useMixFacts } from "#/lib/mix-facts.ts";
import { LEAVE_MOTION, popMotion, reducedMotion, tripMotion } from "#/lib/motion.ts";
import { useBrush } from "#/lib/paint-mode.ts";
import { closePhoneMenu, onSongMenuOpened } from "#/lib/phone-menu.ts";
import { closeNameSheet } from "#/lib/phone-name.ts";
import { setPhonePlayer, usePhonePlayer } from "#/lib/phone-player-open.ts";
import { useTaggingSession } from "#/lib/tagging-session.ts";
import { type ChapterId, type LibraryFacts, markChapterDone } from "#/lib/tutorial.ts";
import {
	type Box,
	type CardPlace,
	grownAround,
	holeAround,
	moved,
	offsetFrom,
	onScreen,
	placeAt,
	placeCard,
} from "#/lib/tutorial-geometry.ts";
import { leaveTutorialSandbox, tutorialSandboxStart } from "#/lib/tutorial-sandbox.ts";
import {
	areaToKeepClear,
	type DeviceState,
	inTutorialOverlay,
	type TourStep,
	type TourTarget,
	TUTORIAL_OVERLAY,
	TUTORIAL_OVERLAY_SELECTOR,
	tourSelector,
} from "#/lib/tutorial-script.ts";
import { crossingReady, useUncovered } from "#/lib/tutorial-transition.ts";
import {
	chapterIn,
	endsChapter,
	firstStepOf,
	stepAfterMade,
	type Tutorial,
} from "#/lib/tutorials.ts";
import { useLibraryFacts } from "#/lib/use-library-facts.ts";
import { useTagKeys } from "#/lib/use-tag-keys.ts";
import { useTutorial } from "#/lib/use-tutorial.ts";

/** Where the lit control is, and which control that is. */
interface Spot {
	box: Box;
	target: TourTarget;
	/** The control is in a popup the browser draws above the page (a menu, a popover). */
	inTopLayer: boolean;
	/** The dialog, popup or marked area the control is in, which its card keeps off. */
	keepClear: Box | null;
}

/**
 * Whether `control` is what is drawn at its own middle: not covered by a picker growing over it,
 * a page sliding in, or a card. What the tutorial draws over the app is looked through: the
 * cover over a reload most of all, which lifts only once a control has been found under it.
 */
function uncoveredAt(control: Element, box: Box): boolean {
	const drawn = document
		.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2)
		.find((element) => !inTutorialOverlay(element));
	return drawn !== undefined && control.contains(drawn);
}

const OPEN_POPUPS = "[role=dialog]:popover-open, [role=menu]:popover-open";

/**
 * Whether a card or menu the control is not in is open: it has the keys, and a press outside only
 * closes it, so the control cannot be used until it goes (a key recorder showing what it saved).
 */
function behindPopup(control: Element): boolean {
	return control.closest("[popover]") === null && document.querySelector(OPEN_POPUPS) !== null;
}

/** Where `target`'s control is, if it can be used: on screen, not covered, not behind a popup. */
function visibleBox(target: TourTarget): { control: Element; box: Box } | null {
	const control = document.querySelector(tourSelector(target));
	if (control === null) {
		return null;
	}
	const rect = control.getBoundingClientRect();
	const box = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
	const seen =
		onScreen(box, { width: innerWidth, height: innerHeight }) &&
		uncoveredAt(control, box) &&
		!behindPopup(control);
	return seen ? { control, box } : null;
}

function sameSpot(a: Spot | null, b: Spot | null): boolean {
	if (a === null || b === null) {
		return a === b;
	}
	return (
		a.target === b.target &&
		a.inTopLayer === b.inTopLayer &&
		!moved(a.box, b.box) &&
		!moved(a.keepClear, b.keepClear)
	);
}

/** Leave the spot as it is this frame. */
const KEEP = Symbol("keep");

/**
 * Whether the app is part way through moving something (a picker opening or closing, a page
 * sliding), not counting the tutorial's own layer or anything that runs forever (a spinner).
 */
function appInMotion(): boolean {
	return document.getAnimations().some((running) => {
		const target = running.effect instanceof KeyframeEffect ? running.effect.target : null;
		return (
			running.playState === "running" &&
			running.effect?.getTiming().iterations !== Infinity &&
			target instanceof Element &&
			!inTutorialOverlay(target)
		);
	});
}

/**
 * Where the spot goes this frame: to `target`'s control when it can be seen; kept on the last
 * control while the app is still moving from one to the other (the next control is usually on
 * its way in), so the ring can travel; else nowhere, rather than on a control already done with.
 */
function nextSpot(target: TourTarget | null, last: Spot | null): Spot | null | typeof KEEP {
	const found = target === null ? null : visibleBox(target);
	if (found !== null && target !== null) {
		// The control's own bump or press squash is not it moving: the ring bumps with it.
		if (animatingItself(found.control)) {
			return KEEP;
		}
		const area = areaToKeepClear(found.control);
		return {
			box: found.box,
			target,
			inTopLayer: found.control.closest("[popover]") !== null,
			keepClear: area === null ? null : screenBox(area),
		};
	}
	const handingOver =
		last !== null && last.target !== target && appInMotion() && visibleBox(last.target) !== null;
	return handingOver ? KEEP : null;
}

/**
 * Marks the lit control `data-tour-lit`, and no other. A control that shows only while the pointer
 * is on its row shows for the tutorial too, by a `data-tour-lit:` variant beside its hover one.
 */
function markLitControl(target: TourTarget | null) {
	const control = target === null ? null : document.querySelector(tourSelector(target));
	for (const marked of document.querySelectorAll(`[${LIT_ATTRIBUTE}]`)) {
		if (marked !== control) {
			marked.removeAttribute(LIT_ATTRIBUTE);
		}
	}
	// Not set again each frame: that would wake every observer of the attribute each frame.
	if (control !== null && control !== undefined && !control.hasAttribute(LIT_ATTRIBUTE)) {
		control.setAttribute(LIT_ATTRIBUTE, "");
	}
}

const LIT_ATTRIBUTE = "data-tour-lit";

/**
 * Brings the lit control to the middle of each scrolling parent that has it past its top or
 * bottom edge (a list below the fold of a side panel), where the ring could not otherwise find
 * it. Only those parents are scrolled: `scrollIntoView` would also shift clipping boxes that
 * the app never scrolls.
 */
function scrollIntoReach(control: Element): void {
	for (let parent = control.parentElement; parent !== null; parent = parent.parentElement) {
		const { overflowY, scrollPaddingTop } = getComputedStyle(parent);
		if (!/(auto|scroll)/.test(overflowY)) {
			continue;
		}
		const rect = control.getBoundingClientRect();
		const room = parent.getBoundingClientRect();
		// A heading pinned at the top of the sidebar's list covers what is under it.
		const covered = Number.parseFloat(scrollPaddingTop) || 0;
		if (rect.top < room.top + covered || rect.bottom > room.bottom) {
			parent.scrollTop += rect.top + rect.height / 2 - (room.top + room.height / 2);
		}
	}
}

/**
 * The lit control's box, looked at every frame, and null while it cannot be seen. When the step
 * moves on, the last control keeps the spot until the next one shows (so the ring travels
 * between them), unless it goes first (then the ring lets go, and springs in at the next).
 */
function useTargetSpot(target: TourTarget | null): Spot | null {
	const [spot, setSpot] = useState<Spot | null>(null);
	const latest = useRef<Spot | null>(null);
	useEffect(() => {
		let frame = 0;
		let reached = false;
		const look = () => {
			markLitControl(target);
			const control = target === null ? null : document.querySelector(tourSelector(target));
			if (control !== null && !reached && !appInMotion()) {
				// Once per step, once the page has settled, so the app's own scrolling is not fought.
				reached = true;
				scrollIntoReach(control);
			}
			const next = nextSpot(target, latest.current);
			if (next !== KEEP && !sameSpot(latest.current, next)) {
				latest.current = next;
				setSpot(next);
			}
			frame = requestAnimationFrame(look);
		};
		look();
		return () => {
			cancelAnimationFrame(frame);
			markLitControl(null);
		};
	}, [target]);
	return spot;
}

/** Whether `control` is running an animation of its own that will end (not an endless one). */
function animatingItself(control: Element | null | undefined): boolean {
	return (
		control
			?.getAnimations()
			.some((running) => running.effect?.getTiming().iterations !== Infinity) ?? false
	);
}

function screenBox(element: Element): Box {
	const rect = element.getBoundingClientRect();
	return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

/** How far the lit control and its ring grow before springing back. */
const BUMP_SCALE = "1.06";

/** The lit control grows a touch and springs back as the ring lands on it. */
function bump(elements: readonly Element[]) {
	for (const element of elements) {
		jump(element, BUMP_SCALE);
	}
}

/** A travel, by id, so a newer one replaces it without stopping a bump or pop. */
const TRAVEL = "travel";

/**
 * Draws `element` where it was (`drawn`) and lets it travel home to where its parent now places
 * it, which keeps following the control meanwhile. Returns the travel, or null with less motion.
 */
function travelHome(element: HTMLElement, drawn: Box, home: Box): Animation | null {
	element
		.getAnimations()
		.find((running) => running.id === TRAVEL)
		?.cancel();
	if (reducedMotion()) {
		return null;
	}
	const travel = element.animate(
		[{ transform: offsetFrom(drawn, home) }, { transform: "none" }],
		tripMotion(Math.hypot(drawn.x - home.x, drawn.y - home.y)),
	);
	travel.id = TRAVEL;
	return travel;
}

/** Grows `element` in where its parent places it. */
function growIn(element: HTMLElement, from: string): Animation | null {
	if (reducedMotion()) {
		return null;
	}
	return element.animate(
		[
			{ transform: from, opacity: 0 },
			{ transform: "none", opacity: 1 },
		],
		popMotion(),
	);
}

/**
 * Runs `then` once the event being dispatched has reached every listener, the control's own
 * handler included. Not a wait: it is the next task, whatever the event's handlers took.
 */
function afterDispatch(then: () => void) {
	setTimeout(then);
}

/** Where the tour is: the step at `index`, or the chapter just finished being celebrated. */
interface TourAt {
	index: number;
	finished: ChapterId | null;
}

type Steps = Tutorial["steps"];

/**
 * The tour gone from the step at `from` on to the one at `to`, stopping where a chapter ends. A
 * step done twice (press and state) counts once.
 */
function goOn(at: TourAt, from: number, to: number, steps: Steps): TourAt {
	if (at.index !== from || at.finished !== null) {
		return at;
	}
	return {
		index: to,
		finished: endsChapter(to - 1, steps) ? (steps[to - 1]?.chapter ?? null) : null,
	};
}

/** What a step can wait for on this device, as it is now. */
function useDeviceState(): DeviceState {
	const painting = useBrush() !== null;
	const tagKeys = useTagKeys().size;
	const tagging = useTaggingSession() !== null;
	const mix = useMixFacts();
	const { playing, current } = usePlayer();
	const playerOpen = usePhonePlayer().open && current !== null;
	return useMemo(
		() => ({ painting, tagKeys, tagging, mix, playing, playerOpen }),
		[painting, tagKeys, tagging, mix, playing, playerOpen],
	);
}

/** Shuts what covers the page on a phone, for the page a step opens to be seen. */
function uncoverPage() {
	closePhoneMenu();
	closeNameSheet();
	setPhonePlayer({ open: false });
}

/**
 * Opens a step's page once, when the step starts: the page may move on (a folder opening) within
 * the step.
 */
function useStepPage(step: TourStep | null, path: string) {
	const router = useRouter();
	const opened = useRef<TourStep | null>(null);
	useEffect(() => {
		if (opened.current === step) {
			return;
		}
		opened.current = step;
		if (step?.route === undefined) {
			return;
		}
		uncoverPage();
		if (router.buildLocation(step.route).pathname !== path) {
			// On a phone the page opens on the tab it belongs to, not on top of the last step's.
			void router.navigate({ ...step.route, state: { phoneOwnTab: true } });
		}
	}, [step, path, router]);
}

/** Ends the step at `index`, when it waits for a press, once its control has had it. */
function useStepPress(step: TourStep | null, index: number, finish: (from: number) => void) {
	useEffect(() => {
		if (step?.advance.kind !== "press") {
			return;
		}
		const { gesture } = step.advance;
		// An iPhone says nothing of a finger that rests on a song but that its menu opened.
		if (gesture === "hold") {
			return onSongMenuOpened(() => finish(index));
		}
		// Seen on the way down, so a control that stops the click still counts; the step moves on
		// once the press has acted, so the next step's page cannot pull the control away first.
		const pressed = (event: MouseEvent) => {
			if (event.target instanceof Element && event.target.closest(tourSelector(step.target))) {
				afterDispatch(() => finish(index));
			}
		};
		document.addEventListener(gesture, pressed, true);
		return () => document.removeEventListener(gesture, pressed, true);
	}, [step, index, finish]);
}

/**
 * Steps through `steps` from the chapter the sandbox started at: opens each step's page and
 * moves on when it is done, stopping at the end of each chapter to celebrate it.
 */
function useTourStep(start: ChapterId, steps: Steps) {
	const [at, setAt] = useState<TourAt>(() => ({
		index: firstStepOf(start, steps),
		finished: null,
	}));
	const step = at.finished === null ? (steps[at.index] ?? null) : null;
	const finishStep = useCallback(
		(index: number) => setAt((now) => goOn(now, index, index + 1, steps)),
		[steps],
	);
	const facts = useLibraryFacts();
	const queryClient = useQueryClient();
	const path = useRouterState({ select: (state) => state.location.pathname });
	const deviceState = useDeviceState();

	useEffect(() => {
		if (at.finished !== null) {
			markChapterDone(at.finished);
			uncoverPage();
		}
	}, [at.finished]);

	useStepPage(step, path);
	useStepPress(step, at.index, finishStep);

	// The library as each step found it, for a step that waits for it to grow.
	const started = useRef<{ index: number; facts: LibraryFacts } | null>(null);
	useEffect(() => {
		if (facts === null || step === null) {
			return;
		}
		if (started.current?.index !== at.index) {
			started.current = { index: at.index, facts };
		}
		const { advance } = step;
		const over =
			(advance.kind === "page" && advance.opened(path)) ||
			(advance.kind === "device" && advance.reached(deviceState));
		const to = over ? at.index + 1 : stepAfterMade(at.index, steps, facts, started.current.facts);
		if (to !== at.index) {
			setAt((now) => goOn(now, at.index, to, steps));
		}
	}, [step, steps, facts, path, deviceState, at.index]);

	return {
		step,
		index: at.index,
		finished: at.finished,
		skip: () => finishStep(at.index),
		carryOn: async () => {
			const next = steps[at.index];
			if (next !== undefined) {
				await startTutorialChapter(next.chapter);
				await queryClient.invalidateQueries();
			}
			setAt((now) => ({ ...now, finished: null }));
		},
	};
}

/** How dark the rest of the app goes around the lit control. */
const DIM = "0 0 0 300vmax rgb(0 0 0 / 0.5)";

/**
 * Bumps the lit control and its ring once the spotlight has landed on them, unless it is sent
 * somewhere else first (the landing is cancelled; the next one bumps instead).
 */
function bumpOnLanding(
	arriving: Animation,
	target: TourTarget,
	ring: Element,
	firstForStep: () => boolean,
) {
	void arriving.finished
		.then(() => {
			if (firstForStep()) {
				const control = document.querySelector(tourSelector(target));
				bump(control === null ? [ring] : [control, ring]);
			}
		})
		.catch(() => undefined);
}

/** The spotlight fades away: the tutorial is over. */
function hideSpotlight(outer: HTMLElement) {
	outer.style.opacity = "0";
	if (!reducedMotion()) {
		outer.animate([{ opacity: 1 }, { opacity: 0 }], LEAVE_MOTION);
	}
}

/** Keeps the spotlight's outer box on the hole: no animation, it follows the control. */
function placeOuter(outer: HTMLElement, hole: Box) {
	// A fade from letting go may still be running; the spot is back, so it is shown at once.
	for (const running of outer.getAnimations()) {
		running.cancel();
	}
	outer.style.width = `${hole.width}px`;
	outer.style.height = `${hole.height}px`;
	outer.style.transform = placeAt(hole);
	outer.style.opacity = "1";
}

/** The ring springs in around its first control (`drawn` null), or travels from where it is drawn. */
function ringArrives(ring: HTMLElement, drawn: Box | null, hole: Box): Animation | null {
	return drawn === null
		? growIn(ring, offsetFrom(grownAround(hole), hole))
		: travelHome(ring, drawn, hole);
}

/**
 * The spotlight: the app dimmed except for a ring around the control to press. The outer box is
 * kept on the control every frame; the ring inside it springs in around the first control and
 * travels from wherever it is drawn to each next one, and the control bumps as it lands.
 */
function Spotlight({ spot, stepKey }: { spot: Spot | null; stepKey: string }) {
	const placed = useRef<HTMLDivElement>(null);
	const ring = useRef<HTMLDivElement>(null);
	const shown = useRef<Spot | null>(null);
	const bumpedFor = useRef<string | null>(null);
	useLayoutEffect(() => {
		const outer = placed.current;
		const ringElement = ring.current;
		const before = shown.current;
		if (outer === null || ringElement === null || before === spot) {
			return;
		}
		shown.current = spot;
		if (spot === null) {
			// Nothing to light: the control went (a picker closing, a page changing). The ring lets
			// go here rather than sit on nothing, and springs in where the next control shows.
			hideSpotlight(outer);
			return;
		}
		const hole = holeAround(spot.box);
		const drawn = before === null ? null : screenBox(ringElement);
		placeOuter(outer, hole);
		if (before?.target === spot.target) {
			return;
		}
		const arriving = ringArrives(ringElement, drawn, hole);
		if (arriving !== null) {
			bumpOnLanding(arriving, spot.target, ringElement, () => {
				const first = bumpedFor.current !== stepKey;
				bumpedFor.current = stepKey;
				return first;
			});
		}
	}, [spot, stepKey]);
	return (
		<div ref={placed} className="absolute top-0 left-0 origin-top-left" style={{ opacity: 0 }}>
			<div
				ref={ring}
				data-tour-ring=""
				className="size-full rounded-xl outline-2 outline-primary"
				style={{ boxShadow: DIM }}
			/>
		</div>
	);
}

interface CardAnchor {
	place: CardPlace;
	target: TourTarget | null;
}

/** The card travels when it moves to another control or to the other side of its control. */
function cardChangedAnchor(before: CardAnchor, now: CardAnchor): boolean {
	return before.target !== now.target || before.place.side !== now.place.side;
}

const CARD_ORIGIN: Record<CardPlace["side"], string> = {
	above: "bottom center",
	below: "top center",
	left: "right center",
	right: "left center",
	middle: "center",
};

/**
 * Keeps the card's outer box at `now`'s place; the card inside grows in the first time and
 * travels from where it is drawn when its anchor changes.
 */
function moveCard(
	outer: HTMLElement,
	inner: HTMLElement,
	before: CardAnchor | null,
	now: CardAnchor,
) {
	const size = { width: inner.offsetWidth, height: inner.offsetHeight };
	const drawn = screenBox(inner);
	outer.style.transform = placeAt(now.place);
	inner.style.transformOrigin = CARD_ORIGIN[now.place.side];
	inner.style.visibility = "visible";
	if (before === null) {
		for (const running of inner.getAnimations()) {
			running.cancel();
		}
		inner.style.opacity = "";
		growIn(inner, "scale(0.85)");
	} else if (cardChangedAnchor(before, now)) {
		travelHome(inner, { ...drawn, ...size }, { ...now.place, ...size });
	}
}

/**
 * The window without what the card keeps off at its top and foot, which the layer has as padding:
 * on a phone, the clock, the keyboard and the tabs.
 */
function roomForCard(card: HTMLElement): Box {
	const layer = card.closest(TUTORIAL_OVERLAY_SELECTOR);
	const { paddingTop, paddingBottom } = getComputedStyle(layer ?? card);
	const [top, foot] = [Number.parseFloat(paddingTop), Number.parseFloat(paddingBottom)];
	return { x: 0, y: top, width: window.innerWidth, height: window.innerHeight - top - foot };
}

/** Where the card goes beside `spot` (in the middle with none), at its size now. */
function cardAnchor(inner: HTMLElement, spot: Spot | null): CardAnchor {
	const size = { width: inner.offsetWidth, height: inner.offsetHeight };
	const place = placeCard(
		spot === null ? null : holeAround(spot.box),
		size,
		roomForCard(inner),
		spot?.keepClear ?? null,
	);
	return { place, target: spot?.target ?? null };
}

/** The card fades where it is while there is nothing lit to sit beside. */
function parkCard(inner: HTMLElement) {
	inner.style.opacity = "0";
	if (!reducedMotion()) {
		inner.animate([{ opacity: 1 }, { opacity: 0 }], LEAVE_MOTION);
	}
}

/**
 * The line beside the lit control. Its outer box is kept beside the control every frame; the
 * card inside travels from where it is drawn when the control or the side it sits on changes,
 * and gives a little with each new step.
 */
function TourCard({
	spot,
	parked,
	stepKey,
	children,
}: {
	spot: Spot | null;
	/** Nothing lit for now: the card waits out of sight, and grows in again beside the next. */
	parked: boolean;
	stepKey: string;
	children: React.ReactNode;
}) {
	const placed = useRef<HTMLDivElement>(null);
	const card = useRef<HTMLDivElement>(null);
	const shown = useRef<CardAnchor | null>(null);
	const poppedFor = useRef<string | null>(null);
	useLayoutEffect(() => {
		const outer = placed.current;
		const inner = card.current;
		if (outer === null || inner === null) {
			return;
		}
		if (parked) {
			if (shown.current !== null) {
				parkCard(inner);
			}
			shown.current = null;
			return;
		}
		const now = cardAnchor(inner, spot);
		const before = shown.current;
		moveCard(outer, inner, before, now);
		shown.current = now;
		// A card growing in needs no pop; one already shown gives a little as its line changes.
		if (poppedFor.current !== stepKey && before !== null && !reducedMotion()) {
			popLanded(inner);
		}
		poppedFor.current = stepKey;
	}, [spot, parked, stepKey]);
	return (
		<div ref={placed} className="absolute top-0 left-0">
			<div
				ref={card}
				role="dialog"
				aria-label="Tutorial"
				className="card-surface pointer-events-auto w-[min(20rem,calc(100vw-2rem))] rounded-2xl p-4 shadow-2xl"
				style={{ visibility: "hidden" }}
			>
				{children}
			</div>
		</div>
	);
}

/**
 * The tutorial over the app while it runs in the sandbox: the spotlight on the control to press
 * and a card with one line about it. Pressing the control (or the library reaching the step's
 * state) moves it on.
 */
/**
 * The whole app dimmed while a finished chapter is celebrated, so the moment has the window to
 * itself; it fades in as the spotlight lifts and out as the next one springs in.
 */
function fadeDim(element: HTMLElement, on: boolean) {
	const [from, to] = on ? ["0", "1"] : ["1", "0"];
	element.style.opacity = to;
	if (!reducedMotion()) {
		element.animate([{ opacity: from }, { opacity: to }], on ? popMotion() : LEAVE_MOTION);
	}
}

function CelebrationDim({ on }: { on: boolean }) {
	const ref = useRef<HTMLDivElement>(null);
	const was = useRef(false);
	useLayoutEffect(() => {
		const element = ref.current;
		if (element === null || was.current === on) {
			return;
		}
		was.current = on;
		fadeDim(element, on);
	}, [on]);
	return <div ref={ref} className="absolute inset-0 bg-black/50" style={{ opacity: 0 }} />;
}

/**
 * Lifts the cover from entering once there is something to look at: the first control lit, or,
 * should that control not show, the page drawn and nothing in the app moving, so the cover can
 * never be left up over the app.
 */
function useCoverLiftsWhenReady(lit: boolean) {
	useEffect(() => {
		if (lit) {
			crossingReady();
			return;
		}
		let frame = 0;
		const look = () => {
			if (!appInMotion()) {
				crossingReady();
				return;
			}
			frame = requestAnimationFrame(look);
		};
		frame = requestAnimationFrame(look);
		return () => cancelAnimationFrame(frame);
	}, [lit]);
}

/** Where the step at `index` is within its chapter: "2 of 5". */
function stepInChapter(index: number, steps: Steps): { number: number; of: number } {
	const chapter = steps[index]?.chapter;
	const first = steps.findIndex((step) => step.chapter === chapter);
	return {
		number: index - first + 1,
		of: steps.filter((step) => step.chapter === chapter).length,
	};
}

/**
 * Draws the tutorial's `layer` above the browser's top layer while the lit control is in a popup
 * there (menus and popovers are drawn above any z-index). A popup opened later still lands above
 * the layer, so it is brought to the front again whenever the lit control changes.
 *
 * It is the layer's first child, so that its effect runs before the ring's and the card's: until
 * the layer is shown they have no size, and a card without one is put where it does not fit.
 */
function AboveTopLayer({
	layer,
	above,
	target,
}: {
	layer: RefObject<HTMLElement | null>;
	above: boolean;
	target: TourTarget | null;
}) {
	// biome-ignore lint/correctness/useExhaustiveDependencies: `target` is what asks for the front again
	useLayoutEffect(() => {
		const element = layer.current;
		if (element === null || !above) {
			return;
		}
		if (element.matches(":popover-open")) {
			element.hidePopover();
		}
		element.showPopover();
	}, [layer, above, target]);
	return null;
}

/** The control to light: the step's, or while a drag is going on, the one to drop on. */
function litTarget(step: TourStep | null, dragging: boolean): TourTarget | null {
	return (dragging ? step?.whileDragging : undefined) ?? step?.target ?? null;
}

function TutorialLayer({ tutorial, start }: { tutorial: Tutorial; start: ChapterId }) {
	const { step, index, finished, skip, carryOn } = useTourStep(start, tutorial.steps);
	const spot = useTargetSpot(litTarget(step, useDragPayload() !== null));
	const chapter = chapterIn(tutorial, step?.chapter ?? null);
	const place = stepInChapter(index, tutorial.steps);
	const uncovered = useUncovered();
	const cardKey = finished === null ? (step?.id ?? "end") : `finished:${finished}`;
	useCoverLiftsWhenReady(spot !== null || finished !== null);
	const lit = uncovered ? spot : null;
	const layer = useRef<HTMLDivElement>(null);
	const above = lit?.inTopLayer ?? false;
	return (
		<div
			ref={layer}
			className="pointer-events-none fixed inset-0 z-[300] m-0 size-full overflow-visible border-0 bg-transparent p-0 max-sm:pt-[env(safe-area-inset-top)] max-sm:pb-[max(var(--keyboard,0px),calc(env(safe-area-inset-bottom)+3.25rem))]"
			popover={above ? "manual" : undefined}
			{...TUTORIAL_OVERLAY}
		>
			<AboveTopLayer layer={layer} above={above} target={lit?.target ?? null} />
			<CelebrationDim on={finished !== null} />
			<Spotlight spot={lit} stepKey={cardKey} />
			{uncovered && (
				<TourCard spot={spot} parked={spot === null && finished === null} stepKey={cardKey}>
					{step === null ? (
						<ChapterDone
							tutorial={tutorial}
							chapter={finished ?? start}
							carryOn={carryOn}
							key={cardKey}
						/>
					) : (
						<>
							<p className="text-muted-foreground text-xs">
								{chapter?.title} · {place.number} of {place.of}
							</p>
							<p className="mt-1 font-medium">{step.text}</p>
							<div className="mt-3 flex justify-end gap-1 pointer-coarse:-mr-2 pointer-coarse:-mb-2">
								<Button
									variant="ghost"
									size="sm"
									className={FINGER_SIZED}
									onClick={leaveTutorialSandbox}
								>
									Leave
								</Button>
								<Button variant="ghost" size="sm" className={FINGER_SIZED} onClick={skip}>
									Skip
								</Button>
							</div>
						</>
					)}
				</TourCard>
			)}
		</div>
	);
}

/** The tutorial over the app, while the window runs in its sandbox. */
export function TutorialSandboxLayer() {
	const start = tutorialSandboxStart();
	const tutorial = useTutorial();
	return start === null || tutorial === null ? null : (
		<TutorialLayer tutorial={tutorial} start={start} />
	);
}

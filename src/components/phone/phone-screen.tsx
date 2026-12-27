import {
	type CSSProperties,
	type ReactNode,
	type Ref,
	type RefObject,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { BackButton } from "#/components/phone/phone-buttons.tsx";
import { usePlayer } from "#/context/player-context.ts";
import { GROW_LAYER_ATTRIBUTE } from "#/lib/grow-card.ts";
import { largeTitleIn, restingTop } from "#/lib/large-title.ts";
import { LIST_BAR_ROOM } from "#/lib/list-bar.ts";
import { reducedMotion } from "#/lib/motion.ts";
import { NAV_DROP, NAV_END, NAV_ROOM_FOR_TITLE_PX, NAV_START } from "#/lib/nav-title-line.ts";
import { SCREEN_SCROLLER_ATTRIBUTE } from "#/lib/phone-navigator.ts";
import { SHADE_ATTRIBUTE } from "#/lib/push-stage.ts";
import { cn } from "#/lib/utils.ts";

/**
 * The screen's buttons in the nav bar, its main action and its menu: each the label of a record
 * that lies behind it (`nav-records`), quiet on one
 * solid ground but for Play, each taking presses 44 points wide.
 */
const NAV_TOOLS = cn(
	"nav-records col-start-3 row-start-1 flex items-center justify-end justify-self-end gap-3.5 pr-1.5 [&>div]:h-9 [&>div]:gap-3.5",
	"[&_button]:h-9 [&_button]:min-h-0 [&_button]:min-w-9 [&_button]:justify-center [&_button]:rounded-full [&_button]:border-0 [&_button]:px-2 [&_button]:font-semibold [&_button]:shadow-none [&_button_svg]:size-[1.125rem]",
	// All but the one the screen is come to for (`NAV_MAIN_ATTRIBUTE`), which keeps its own colours.
	"[&_button:not([data-nav-main])]:bg-nav-tool! [&_button:not([data-nav-main])]:text-foreground",
	"[&_button]:touch-target",
);

/** What has gone under the nav bar. */
interface Under {
	/** Anything at all, so the bar needs a ground of its own. */
	content: boolean;
	/** The screen's large title, which the bar then shows small. */
	title: string | null;
	/** A finger took it there. A screen put back where it was left has its bar's ground at once. */
	scrolled: boolean;
}

const TOUCHES = ["touchstart", "touchend", "touchcancel"] as const;

const NOTHING: Under = { content: false, title: null, scrolled: false };

/**
 * Reads what of `bar`'s screen has scrolled under it. The large title starts on the bar's own line,
 * beside the way back, so it has gone once the last of its lines is half out of the bar; the bar
 * takes its ground then, not before, so the title is never seen through it.
 */
function readUnder(bar: HTMLElement, scroller: HTMLElement): Omit<Under, "scrolled"> {
	const heading = largeTitleIn(scroller);
	if (!heading) {
		return { content: scroller.scrollTop > 0, title: null };
	}
	const { bottom, height } = bar.getBoundingClientRect();
	const gone =
		scroller.scrollTop > 0 && heading.getBoundingClientRect().bottom <= bottom - height / 2;
	return { content: gone, title: gone ? heading.textContent.trim() : null };
}

function useUnder(bar: RefObject<HTMLElement | null>) {
	const [under, setUnder] = useState(NOTHING);
	useLayoutEffect(() => {
		const el = bar.current;
		// Found from the bar: what scrolls comes after it, so a ref to it is not set yet.
		const scroller = el?.parentElement?.querySelector<HTMLElement>(
			`[${SCREEN_SCROLLER_ATTRIBUTE}]`,
		);
		if (!(el && scroller)) {
			return undefined;
		}
		let scrolled = false;
		const read = () => {
			const next = { ...readUnder(el, scroller), scrolled };
			setUnder((now) => (now.content === next.content && now.title === next.title ? now : next));
		};
		let touching = false;
		/** It stopped with the finger still on it, so it comes to rest as the finger lifts. */
		let stopped = false;
		const rest = () => {
			stopped = scrolled && touching;
			const top = restingTop(scroller);
			if (scrolled && !touching && top !== scroller.scrollTop) {
				scroller.scrollTo({ top, behavior: reducedMotion() ? "instant" : "smooth" });
			}
		};
		const onTouch = (e: TouchEvent) => {
			scrolled = true;
			touching = e.touches.length > 0;
			if (stopped && !touching) {
				rest();
			}
		};
		read();
		scroller.addEventListener("scroll", read, { passive: true });
		scroller.addEventListener("scrollend", rest);
		for (const touch of TOUCHES) {
			scroller.addEventListener(touch, onTouch, { passive: true });
		}
		return () => {
			scroller.removeEventListener("scroll", read);
			scroller.removeEventListener("scrollend", rest);
			for (const touch of TOUCHES) {
				scroller.removeEventListener(touch, onTouch);
			}
		};
	}, [bar]);
	return under;
}

/** The way back, as the nav bar names it. */
export interface Back {
	label: string;
	go: () => void;
}

/**
 * The bar over a screen: back to the screen it was opened from, its title once the large one has
 * scrolled away, and its round buttons. Clear at rest; what scrolls under it blurs.
 */
function NavBar({
	back,
	onTools,
	onSaveSlot,
}: {
	back: Back | null;
	onTools: (el: HTMLElement | null) => void;
	onSaveSlot: ((el: HTMLElement | null) => void) | undefined;
}) {
	const bar = useRef<HTMLDivElement>(null);
	const { content, title, scrolled } = useUnder(bar);
	const { playing } = usePlayer();
	const fade = scrolled && "transition-opacity motion-leave";
	// Kept while it fades away.
	const [shown, setShown] = useState(title);
	if (title !== null && title !== shown) {
		setShown(title);
	}
	return (
		// The screen's large title is on this line, under the bar: only the bar's buttons take presses.
		<div
			ref={bar}
			className="pointer-events-none absolute inset-x-0 top-0 z-30 pt-[env(safe-area-inset-top)] [&_button]:pointer-events-auto"
		>
			<div
				aria-hidden="true"
				className={cn(
					"absolute inset-0 border-hairline border-b bg-canvas/85 backdrop-blur-md",
					fade,
					!content && "opacity-0",
				)}
			/>
			{/* The title keeps to the middle of the screen while there is room beside the buttons. */}
			<div className="relative grid h-11 grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] items-center gap-2 px-3">
				{back && (
					<BackButton
						bare
						label={back.label}
						onPress={back.go}
						className="row-start-1 justify-self-start"
					/>
				)}
				<div
					aria-hidden="true"
					className={cn(
						"pointer-events-none col-start-2 row-start-1 min-w-0 truncate font-semibold text-md",
						fade,
						title === null && "opacity-0",
					)}
				>
					{shown}
				</div>
				<div
					ref={onTools}
					data-under={content || undefined}
					data-spin={playing || undefined}
					className={NAV_TOOLS}
				/>
			</div>
			{onSaveSlot && (
				// Hangs under the bar, so a failed save shows however far down the form is, and at its end,
				// clear of the large title.
				<div
					ref={onSaveSlot}
					className="absolute top-full right-3 mt-1 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-full border border-foreground/10 bg-popover px-3 py-1.5 text-xs shadow-md empty:hidden"
				/>
			)}
		</div>
	);
}

/** Gives `onElement` the element as a ref does, and says how wide it is. */
function useWidthOf(onElement: (el: HTMLElement | null) => void) {
	const [el, setEl] = useState<HTMLElement | null>(null);
	const [width, setWidth] = useState(0);
	useLayoutEffect(() => {
		if (!el) {
			return undefined;
		}
		const watch = new ResizeObserver(() => setWidth(el.offsetWidth));
		watch.observe(el);
		setWidth(el.offsetWidth);
		return () => watch.disconnect();
	}, [el]);
	const ref = (next: HTMLElement | null) => {
		setEl(next);
		onElement(next);
	};
	return { ref, width };
}

/**
 * One screen of the phone: what it holds scrolls from the top of the display, under the nav bar.
 * Screens lie over one another and are moved whole (`PushStage`).
 */
export function PhoneScreen({
	ref,
	showing,
	label,
	back,
	inert = false,
	onTools,
	onSaveSlot,
	scroller,
	foot,
	className,
	children,
}: {
	ref: Ref<HTMLElement>;
	/** Tells what it shows from what it showed before, whose title its bar then drops at once. */
	showing: string | number;
	/** What it is, for a screen reader; none for a page, which says so itself. */
	label?: string | undefined;
	/** Null where there is nothing to go back to. */
	back: Back | null;
	/** Something covers it. */
	inert?: boolean;
	onTools: (el: HTMLElement | null) => void;
	/** Where its forms say whether they are saved. */
	onSaveSlot?: (el: HTMLElement | null) => void;
	scroller?: RefObject<HTMLDivElement | null>;
	/** Under what scrolls, e.g. a form's buttons. */
	foot?: ReactNode;
	/** For what scrolls. */
	className?: string;
	children: ReactNode;
}) {
	const toolsWidth = useWidthOf(onTools);
	const crowded = toolsWidth.width > NAV_ROOM_FOR_TITLE_PX;
	return (
		<section
			ref={ref}
			aria-label={label}
			tabIndex={-1}
			inert={inert}
			style={
				{
					[NAV_START]: back && !crowded ? "1.5rem" : "0rem",
					[NAV_END]: crowded ? "0px" : `${toolsWidth.width}px`,
					[NAV_DROP]: crowded ? "2.75rem" : "0rem",
				} as CSSProperties
			}
			// The shadow falls on the screen under this one while the two move.
			className="absolute inset-0 isolate flex flex-col bg-canvas shadow-[-0.5rem_0_1.5rem_oklch(0_0_0/12%)] outline-none"
		>
			<NavBar key={showing} back={back} onTools={toolsWidth.ref} onSaveSlot={onSaveSlot} />
			<div
				ref={scroller}
				className={cn(
					LIST_BAR_ROOM,
					"@container/main relative flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden overscroll-contain scroll-pt-[calc(env(safe-area-inset-top)+2.75rem+var(--list-bar-room))] scroll-pb-[var(--phone-float,0px)] pt-[env(safe-area-inset-top)]",
					className,
				)}
				{...{ [SCREEN_SCROLLER_ATTRIBUTE]: "", [GROW_LAYER_ATTRIBUTE]: "" }}
			>
				{children}
			</div>
			{foot}
			<div
				aria-hidden="true"
				className="pointer-events-none absolute inset-0 z-40 bg-black opacity-0"
				{...{ [SHADE_ATTRIBUTE]: "" }}
			/>
		</section>
	);
}

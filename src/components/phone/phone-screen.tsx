import { type ReactNode, type Ref, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { BackButton } from "#/components/phone/phone-buttons.tsx";
import { GROW_LAYER_ATTRIBUTE } from "#/lib/grow-card.ts";
import { largeTitleIn, restingTop } from "#/lib/large-title.ts";
import { reducedMotion } from "#/lib/motion.ts";
import { SCREEN_SCROLLER_ATTRIBUTE } from "#/lib/phone-navigator.ts";
import { SHADE_ATTRIBUTE } from "#/lib/push-stage.ts";
import { cn } from "#/lib/utils.ts";

/**
 * The screen's buttons in the nav bar (search, sort, its menu, a search's Cancel): the accent on
 * one solid ground, since the record lies behind them, each taking presses 44 points wide. An open
 * search takes the whole bar, as on an iPhone.
 */
const NAV_TOOLS = cn(
	"col-start-3 row-start-1 flex items-center justify-end gap-2 group-has-[[data-search-open]]/nav:col-span-full group-has-[[data-search-open]]/nav:min-w-0 [&>div]:h-9",
	"[&_button]:relative [&_button]:h-9 [&_button]:min-h-0 [&_button]:min-w-9 [&_button]:justify-center [&_button]:rounded-full [&_button]:border-0 [&_button]:bg-nav-tool! [&_button]:px-2 [&_button]:font-semibold [&_button]:text-primary [&_button]:shadow-none [&_button_svg]:size-[1.125rem]",
	"[&_button]:after:absolute [&_button]:after:-inset-x-1 [&_button]:after:top-1/2 [&_button]:after:h-11 [&_button]:after:-translate-y-1/2 [&_button]:after:content-['']",
	// A menu button that names its choice (a sort) shows only its icon here; the words stay its name.
	"[&_button[aria-haspopup=menu]]:gap-0 [&_button[aria-haspopup=menu]]:text-[0px]",
	"[&_search[data-search-open]]:h-9 [&_search[data-search-open]]:rounded-full [&_search[data-search-open]]:bg-nav-tool [&_search[data-search-open]]:px-3 [&_search[data-search-open]_button]:bg-transparent!",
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

/** Reads what of `bar`'s screen has scrolled under it. */
function readUnder(bar: HTMLElement, scroller: HTMLElement): Omit<Under, "scrolled"> {
	const heading = largeTitleIn(scroller);
	const gone = heading
		? heading.getBoundingClientRect().bottom <= bar.getBoundingClientRect().bottom
		: false;
	return {
		content: scroller.scrollTop > 0,
		title: gone ? (heading?.textContent.trim() ?? null) : null,
	};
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
	const fade = scrolled && "transition-opacity motion-leave";
	// Kept while it fades away.
	const [shown, setShown] = useState(title);
	if (title !== null && title !== shown) {
		setShown(title);
	}
	return (
		<div ref={bar} className="absolute inset-x-0 top-0 z-30 pt-[env(safe-area-inset-top)]">
			<div
				aria-hidden="true"
				className={cn(
					"absolute inset-0 border-hairline border-b bg-canvas/85 backdrop-blur-md",
					fade,
					!content && "opacity-0",
				)}
			/>
			{/* The title keeps to the middle of the screen while there is room beside the buttons. */}
			<div className="group/nav relative grid h-11 grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] has-[[data-search-open]]:grid-cols-1 items-center gap-2 px-3">
				{back && (
					<BackButton
						label={back.label}
						onPress={back.go}
						className="row-start-1 justify-self-start group-has-[[data-search-open]]/nav:hidden"
					/>
				)}
				<div
					aria-hidden="true"
					className={cn(
						"pointer-events-none col-start-2 row-start-1 min-w-0 truncate font-semibold text-md group-has-[[data-search-open]]/nav:hidden",
						fade,
						title === null && "opacity-0",
					)}
				>
					{shown}
				</div>
				<div ref={onTools} className={NAV_TOOLS} />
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
	return (
		<section
			ref={ref}
			aria-label={label}
			tabIndex={-1}
			inert={inert}
			// The shadow falls on the screen under this one while the two move.
			className="absolute inset-0 isolate flex flex-col bg-canvas shadow-[-0.5rem_0_1.5rem_oklch(0_0_0/12%)] outline-none"
		>
			<NavBar key={showing} back={back} onTools={onTools} onSaveSlot={onSaveSlot} />
			<div
				ref={scroller}
				className={cn(
					"@container/main relative flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden overscroll-contain scroll-pt-[calc(env(safe-area-inset-top)+2.75rem)] scroll-pb-[var(--phone-float,0px)] pt-[calc(env(safe-area-inset-top)+2.75rem)]",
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

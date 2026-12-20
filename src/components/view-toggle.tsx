import { Tabs, TabsIndicator, TabsList, TabsTab } from "@ui-sdk/react/tabs";
import { Disc3, ListMusic, Mic2 } from "lucide-react";
import { type ComponentProps, type ReactNode, useEffect, useRef } from "react";
import { PHONE_SEGMENTS } from "#/components/page-header.tsx";
import type { LibraryView } from "#/lib/api.ts";
import type { TourTarget } from "#/lib/tutorial-script.ts";
import { cn } from "#/lib/utils.ts";

export type View = LibraryView;

/**
 * The app's one tab style: labels on a rule, the chosen one underlined in the accent colour.
 * For switching a page, panel or drawer between views; `count` follows the label as a figure.
 * Arrow keys, Home and End move between tabs (UI SDK Tabs); the underline slides to the chosen
 * tab. Tabs that do not fit scroll sideways, and the chosen one is scrolled into view.
 */
export function Segmented<T extends string>({
	value,
	onChange,
	label,
	items,
	compact = true,
	ruled = true,
	className,
}: {
	value: T;
	onChange: (v: T) => void;
	label: string;
	items: readonly {
		value: T;
		label: string;
		icon?: ReactNode;
		count?: number | undefined;
		/** The tutorial's name for the tab, when it lights it. */
		tour?: TourTarget;
	}[];
	/** Swap the words for the icons when the page is narrow (on by default). */
	compact?: boolean;
	/** Draw a rule under the tabs; off where they sit on a header's bottom edge, which is the rule. */
	ruled?: boolean;
	className?: string;
}) {
	const listRef = useRef<HTMLDivElement>(null);
	// Slides from one tab to another, not from the row's start as the page opens.
	const opened = useRef<T | null>(value);
	if (opened.current !== null && opened.current !== value) {
		opened.current = null;
	}
	const slides = opened.current === null;
	useEffect(() => {
		const list = listRef.current;
		if (!list) {
			return;
		}
		// Not passive, so the page does not scroll as well.
		list.addEventListener("wheel", scrollSidewaysOnWheel, { passive: false });
		const markEdges = () => markOverflowEdges(list);
		markEdges();
		list.addEventListener("scroll", markEdges, { passive: true });
		const watch = new ResizeObserver(markEdges);
		watch.observe(list);
		return () => {
			list.removeEventListener("wheel", scrollSidewaysOnWheel);
			list.removeEventListener("scroll", markEdges);
			watch.disconnect();
		};
	}, []);
	return (
		<Tabs<T>
			// Its own layout box, so the list's negative margin adds to a parent's instead of merging.
			className="flow-root min-w-0 max-w-full"
			value={value}
			onValueChange={(next) => {
				if (next !== null) {
					onChange(next);
				}
			}}
		>
			<TabsList
				aria-label={label}
				className={cn(
					// The underline hangs 1px below the tabs, over the rule; the padding keeps it inside the
					// scroller, which would clip it.
					"no-scrollbar fades-at-overflow relative flex min-w-0 gap-5 overflow-x-auto overflow-y-hidden pb-px",
					ruled ? "shadow-[inset_0_-1px_0_var(--color-border)]" : "-mb-px",
					className,
				)}
				ref={listRef}
			>
				{items.map((item) => (
					<TabsTab
						key={item.value}
						value={item.value}
						data-hint={item.label}
						data-tour={item.tour}
						className={cn(
							"flex shrink-0 items-baseline gap-1.5 whitespace-nowrap pt-1 pb-2.5 font-medium text-[0.84375rem] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-ring/60 data-selected:text-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:self-center",
						)}
					>
						{/* The icon stands in for the words once the page is too narrow for them (42rem). */}
						{item.icon && compact && (
							<span className="hidden @max-2xl/main:contents">{item.icon}</span>
						)}
						<span className={cn(item.icon && compact && "@max-2xl/main:sr-only")}>
							{item.label}
						</span>
						{item.count !== undefined && item.count > 0 && (
							<span className="font-mono text-2xs text-muted-foreground tabular-nums in-data-selected:text-foreground">
								{item.count.toLocaleString()}
							</span>
						)}
					</TabsTab>
				))}
				<TabsIndicator
					className={cn(
						"absolute bottom-0 left-0 h-[3px] w-(--active-tab-width) translate-x-(--active-tab-left) rounded-t-xs bg-primary",
						slides && "transition-[translate,width] motion-pop motion-reduce:transition-none",
					)}
				/>
			</TabsList>
		</Tabs>
	);
}

/**
 * `Segmented` as an iPhone's segmented control, as a phone's header shows a page's tabs: for a
 * setting of two or three choices on a phone.
 */
export function SegmentedPill<T extends string>(
	props: Omit<ComponentProps<typeof Segmented<T>>, "compact" | "ruled" | "className">,
) {
	return (
		<div
			className={cn(
				PHONE_SEGMENTS,
				"w-full min-w-0 [&_[data-slot=tabs-tab]]:min-h-10 [&_[data-slot=tabs-tab]]:items-center",
				// With the track's edge, 44 points to touch.
				"[&_[data-slot=tabs-tab]]:after:absolute [&_[data-slot=tabs-tab]]:after:inset-x-0 [&_[data-slot=tabs-tab]]:after:-inset-y-0.5",
			)}
		>
			<Segmented {...props} compact={false} ruled={false} />
		</div>
	);
}

/**
 * Marks which ends of a sideways scroller have more tabs past them, so those ends fade out
 * (`.fades-at-overflow` in `styles.css`) instead of cutting a tab's word in half.
 */
function markOverflowEdges(list: HTMLElement) {
	const hiddenBefore = list.scrollLeft > 1;
	const hiddenAfter = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
	list.toggleAttribute("data-more-before", hiddenBefore);
	list.toggleAttribute("data-more-after", hiddenAfter);
}

/** A mouse wheel only scrolls up and down; turn that into sideways scrolling on a tab row. */
function scrollSidewaysOnWheel(event: WheelEvent) {
	const list = event.currentTarget;
	if (!(list instanceof HTMLElement)) {
		return;
	}
	const sideways = Math.abs(event.deltaX) > Math.abs(event.deltaY);
	if (sideways || list.scrollWidth <= list.clientWidth) {
		return;
	}
	event.preventDefault();
	list.scrollLeft += event.deltaY;
}

export function ViewToggle({
	view,
	onChange,
	counts,
}: {
	view: View;
	onChange: (v: View) => void;
	/** How many each view lists, on its tab. */
	counts?: Partial<Record<View, number>>;
}) {
	return (
		<Segmented
			value={view}
			onChange={onChange}
			label="Library view"
			compact
			// Sits on the page header's bottom edge, which is its rule.
			ruled={false}
			items={[
				{ value: "albums", label: "Albums", icon: <Disc3 />, count: counts?.albums },
				{ value: "songs", label: "Songs", icon: <ListMusic />, count: counts?.songs },
				{ value: "artists", label: "Artists", icon: <Mic2 />, count: counts?.artists },
			]}
		/>
	);
}

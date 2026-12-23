import { Check, Plus, Tag as TagMark } from "lucide-react";
import { type ReactNode, useCallback, useLayoutEffect, useRef } from "react";
import { TagTreeName } from "#/components/tag-icon.tsx";
import { holderOf, topAtRest } from "#/lib/drawn-scale.ts";
import { LIST_EDGE } from "#/lib/list-edge-motion.ts";
import { laidOutRect, useListMotion } from "#/lib/list-motion.ts";
import type { Option, OptionCursor } from "#/lib/option-cursor.ts";
import { SCREEN_SCROLLER_ATTRIBUTE } from "#/lib/phone-navigator.ts";
import type { TagLevel, TagOption } from "#/lib/tag-options.ts";
import type { TagNode } from "#/lib/tag-tree.ts";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { useTagIcons } from "#/lib/use-library-tags.ts";
import { cn } from "#/lib/utils.ts";

/**
 * A list that opens over what is under its field. A finger's pushes that down instead: over a
 * phone's sheet it would cover the buttons at the foot, and be cut to what is left above them.
 */
export const UNDER_FIELD =
	"card-surface absolute pointer-coarse:static inset-x-0 pointer-coarse:inset-auto top-full z-20 mt-1 p-1";

/** A level's step in from the one above it, in pixels. */
const STEP = 16;

/**
 * Scrolls `list` as little as shows the cursor's row; from the first row, to the levels above it
 * too, as the keys go no further up.
 */
function scrollToCursor<Item extends Option>(list: HTMLElement, cursor: OptionCursor<Item>) {
	const row = document.getElementById(cursor.idOf(cursor.at));
	if (row === null) {
		return;
	}
	if (cursor.options.findIndex((option) => option.pickable) === cursor.at) {
		list.scrollTop = 0;
	}
	// Where the row is going: it may still be sliding there as the list narrows.
	const box = laidOutRect(row);
	const view = list.getBoundingClientRect();
	list.scrollTop += Math.min(0, box.top - view.top) + Math.max(0, box.bottom - view.bottom);
}

/** The list's height where there is room for it, the least it is ever cut to, and its gap from the edge. */
const FULL_HEIGHT = 256;
const LEAST_HEIGHT = 96;
const EDGE_GAP = 8;

/** Where the top of `list` comes to rest: a popup it is in may still be growing into its place. */
function restingTop(list: HTMLElement): number {
	const { top } = list.getBoundingClientRect();
	const popup = list.closest<HTMLElement>("[data-side]");
	if (popup === null) {
		return top;
	}
	const [, originY = "0"] = getComputedStyle(popup).transformOrigin.split(" ");
	return topAtRest(top, holderOf(popup), Number.parseFloat(originY));
}

/**
 * Ends `list` above the foot of the window, or of what a phone's keyboard leaves of it. In a
 * phone's screen or sheet it is as tall as it can be: that scrolls to show the rest of it.
 */
function fitWindow(list: HTMLElement) {
	const view = window.visualViewport;
	const foot = view ? view.offsetTop + view.height : window.innerHeight;
	const room = foot - EDGE_GAP - restingTop(list);
	const scrolls = list.closest(`[${SCREEN_SCROLLER_ATTRIBUTE}]`) !== null;
	const height = scrolls ? FULL_HEIGHT : Math.max(LEAST_HEIGHT, Math.min(FULL_HEIGHT, room));
	list.style.maxHeight = `${height}px`;
}

/** Fits `list` as it shows, and again as a phone's keyboard comes and goes. */
function keepFitted(list: HTMLElement): () => void {
	const fit = () => fitWindow(list);
	fit();
	// The popup it opened with is put in its place after what it holds is drawn.
	const placed = requestAnimationFrame(fit);
	window.visualViewport?.addEventListener("resize", fit);
	return () => {
		cancelAnimationFrame(placed);
		window.visualViewport?.removeEventListener("resize", fit);
	};
}

/** The rows of a list under a field, which keeps the focus while they are pressed. */
export function OptionList<Item extends Option>({
	cursor,
	className,
	children,
}: {
	cursor: OptionCursor<Item>;
	className?: string;
	children: ReactNode;
}) {
	const { held, at } = cursor;
	const list = useRef<HTMLDivElement | null>(null);
	const moveRows = useListMotion({ movesOnly: true });
	const listRef = useCallback(
		(element: HTMLDivElement | null) => {
			list.current = element;
			const letGo = element && keepFitted(element);
			const stopMoving = moveRows(element);
			return () => {
				letGo?.();
				stopMoving?.();
			};
		},
		[moveRows],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: scrolls as the cursor moves, not as it is drawn again
	useLayoutEffect(() => {
		if (held.scrolls && list.current) {
			scrollToCursor(list.current, cursor);
		}
	}, [held, at]);
	return (
		<div
			ref={listRef}
			{...LIST_EDGE}
			id={cursor.listId}
			role="listbox"
			tabIndex={-1}
			onMouseDown={(e) => e.preventDefault()}
			className={cn("overflow-y-auto overscroll-contain", className)}
		>
			{children}
		</div>
	);
}

/**
 * One row of an `OptionList`: lit under the cursor, ticked when `on`, quiet when not pickable, with
 * `end` at its right.
 */
export function ListOption<Item extends Option>({
	cursor,
	index,
	on = false,
	depth = 0,
	tour,
	end,
	children,
}: {
	cursor: OptionCursor<Item>;
	index: number;
	on?: boolean | undefined;
	depth?: number;
	tour?: TourTarget | undefined;
	end?: ReactNode;
	children: ReactNode;
}) {
	const option = cursor.options[index];
	if (option === undefined) {
		return null;
	}
	const active = index === cursor.at;
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: the field over the list takes the keys
		<div
			id={cursor.idOf(index)}
			role="option"
			tabIndex={-1}
			aria-selected={active}
			aria-checked={on}
			aria-disabled={!option.pickable}
			// On the click, not the press: the tutorial counts a click on the option it lights.
			onClick={() => cursor.pick(option)}
			// A list scrolled by the keys passes under a still pointer, which must not take the cursor.
			onMouseMove={(e) => {
				if (!active && (e.movementX !== 0 || e.movementY !== 0)) {
					cursor.hover(option);
				}
			}}
			{...(tour && option.pickable ? tourTarget(tour) : {})}
			style={{ paddingLeft: `${8 + depth * STEP}px` }}
			className={cn(
				"flex cursor-default items-center gap-2 rounded-md py-1.5 pr-2 text-sm pointer-coarse:min-h-11 [&_svg]:size-4 [&_svg]:shrink-0",
				active && "bg-muted",
				!option.pickable && "text-muted-foreground",
			)}
		>
			{children}
			{on && <Check className="text-primary" />}
			{end}
		</div>
	);
}

export function OptionCount({ count }: { count: number }) {
	return (
		<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
			{count.toLocaleString()}
		</span>
	);
}

/** A tag's mark and name where the tree shows it; its own emoji, when it has one, is with the name. */
function LevelName({ level }: { level: TagLevel }) {
	const icon = useTagIcons().get(level.node.name.toLowerCase());
	return (
		<>
			{icon === undefined && <TagMark className="text-muted-foreground" />}
			<TagTreeName name={level.node.name} section="pickers" className="flex-1" />
		</>
	);
}

/** One tag of the tree, or the row that makes a new one. */
export function TagOptionRow<Item extends Option>({
	option,
	trailing,
	...row
}: {
	cursor: OptionCursor<Item>;
	index: number;
	option: TagOption;
	on?: boolean | undefined;
	/** What stands at the end of a tag's row in place of its number of songs. */
	trailing?: ((tag: TagLevel) => ReactNode) | undefined;
	tour?: TourTarget | undefined;
}) {
	if (option.kind === "new") {
		return (
			<ListOption {...row}>
				<Plus className="text-primary" />
				<span className="min-w-0 flex-1 truncate">New tag “{option.name}”</span>
			</ListOption>
		);
	}
	const end = trailing
		? trailing(option)
		: option.node.id !== null && <OptionCount count={option.node.trackCount} />;
	return (
		<ListOption {...row} depth={option.depth} end={end}>
			<LevelName level={option} />
		</ListOption>
	);
}

/**
 * The library's tags as a tree to pick from, under a field that filters it (`tagRows`): the one
 * list every tag picker opens. `children` stand in for it while it finds nothing.
 */
export function TagTree<Item extends TagOption>({
	cursor,
	isOn,
	trailing,
	tour,
	className,
	children,
}: {
	cursor: OptionCursor<Item>;
	/** Whether a tag is ticked, by its name. */
	isOn?: (name: string) => boolean;
	trailing?: (tag: TagLevel) => ReactNode;
	/** The tutorial's name for a tag's row, on the tags it can point at. */
	tour?: ((tag: TagNode) => TourTarget | undefined) | undefined;
	className?: string;
	children: ReactNode;
}) {
	return (
		<OptionList cursor={cursor} {...(className === undefined ? {} : { className })}>
			{cursor.options.map((option, index) => (
				<TagOptionRow
					key={option.key}
					cursor={cursor}
					index={index}
					option={option}
					on={option.kind === "level" && isOn?.(option.node.name)}
					trailing={trailing}
					tour={option.kind === "level" ? tour?.(option.node) : undefined}
				/>
			))}
			{cursor.options.length === 0 && (
				<p className="px-2 py-1.5 text-muted-foreground text-sm">{children}</p>
			)}
		</OptionList>
	);
}

/** Why a picker lists no tag: none holds what was typed, or there are none to pick. */
export const noTagsText = (query: string) =>
	query.trim() === "" ? "No tags yet." : `No tag contains “${query.trim()}”.`;

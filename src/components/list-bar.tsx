import { Popover, PopoverTrigger } from "@ui-sdk/react/popover";
import { ListFilter, Search as SearchIcon, X } from "lucide-react";
import {
	createContext,
	type KeyboardEvent,
	type ReactNode,
	type Ref,
	useContext,
	useRef,
} from "react";
import { FormSheet } from "#/components/phone/bottom-sheet.tsx";
import { SortMenu } from "#/components/sort-menu.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import { Select, type SelectOption } from "#/components/ui/select.tsx";
import { focusListRow } from "#/lib/keys.ts";
import { BAR_CONTROL, BAR_WORD, LIST_BAR_ATTRIBUTE, showFromTop } from "#/lib/list-bar.ts";
import { LIST_PINNED } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import type { ShortcutId } from "#/lib/shortcuts.ts";
import type { ListSort, SortOption } from "#/lib/sorting.ts";
import type { TourTarget } from "#/lib/tutorial-script.ts";
import { usePhoneLayout, useTouch } from "#/lib/use-phone-layout.ts";
import { useShortcutLabel } from "#/lib/use-shortcuts.ts";
import { cn } from "#/lib/utils.ts";

/** Whether the bar is the page's own, whose search ⌘F or / puts the cursor in. */
const PinnedContext = createContext(true);

/**
 * What searches, filters and sorts a list, in one row over it: the search at the left, taking the
 * room, then the filter, then the sort. Pinned while the list scrolls. The first thing in the box
 * that holds the list, so it stays for as long as the list does. `pinned={false}` for a list inside
 * a card or a row, which scrolls with the rest and is not the page's own search.
 */
export function ListBar({
	pinned = true,
	className,
	children,
}: {
	pinned?: boolean;
	className?: string | undefined;
	children: ReactNode;
}) {
	return (
		<PinnedContext.Provider value={pinned}>
			<div
				{...LIST_PINNED}
				{...{ [pinned ? LIST_BAR_ATTRIBUTE : "data-inner-bar"]: "" }}
				className={cn(
					"@container/bar flex h-(--list-bar-height) shrink-0 items-center gap-1 border-hairline border-b max-sm:gap-0",
					PAGE_SIDES,
					pinned && "sticky top-0 z-20 bg-well",
					className,
				)}
			>
				{children}
			</div>
		</PinnedContext.Provider>
	);
}

/** A key written as a small cap: the one that puts the cursor in the field. */
function KeyCap({ children }: { children: ReactNode }) {
	return (
		<kbd className="flex pointer-coarse:hidden h-4 shrink-0 items-center rounded border px-1.5 font-sans text-2xs text-muted-foreground leading-none">
			{children}
		</kbd>
	);
}

/**
 * The search's own look: a magnifier, lit while something is typed, what is given, how many it
 * found, and the cross that empties it. The key that leads there shows until the field is used.
 */
function Field({
	active,
	count,
	onClear,
	shortcut,
	tour,
	className,
	children,
}: {
	active: boolean;
	count?: ReactNode;
	/** None while there is nothing to clear with one press. */
	onClear: (() => void) | undefined;
	/** The key that leads here; the page's search has one of its own. */
	shortcut?: ShortcutId;
	tour?: TourTarget | undefined;
	className?: string;
	children: ReactNode;
}) {
	const pinned = useContext(PinnedContext);
	const pageKey = useShortcutLabel(shortcut ?? "pageSearch");
	const keyShown = !useTouch() && (pinned || shortcut !== undefined) && !active;
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a press beside the text only puts the cursor in it, as a press on it does.
		<search
			data-tour={tour}
			className={cn(
				"group/field relative flex h-full min-w-32 flex-1 cursor-text sm:@max-[26rem]/bar:min-w-20 items-center gap-2",
				className,
			)}
			onMouseDown={(e) => {
				if (!(e.target as Element).closest("input, button, [role=option]")) {
					e.preventDefault();
					e.currentTarget.querySelector("input")?.focus();
				}
			}}
		>
			<SearchIcon
				aria-hidden="true"
				className={cn(
					"size-3.5 shrink-0 max-sm:size-4",
					active ? "text-primary" : "text-muted-foreground/70",
				)}
			/>
			{children}
			{count !== undefined && active && (
				<span aria-live="polite" className="shrink-0 text-muted-foreground text-xs tabular-nums">
					{count}
				</span>
			)}
			{onClear && (
				<button
					type="button"
					aria-label="Clear search"
					className="grid size-5 pointer-coarse:size-11 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
					// The cursor stays in the field.
					onMouseDown={(e) => e.preventDefault()}
					onClick={onClear}
				>
					<X className="size-3.5" />
				</button>
			)}
			{keyShown && (
				<span className="@max-[26rem]/bar:hidden group-focus-within/field:hidden">
					<KeyCap>{pageKey}</KeyCap>
				</span>
			)}
		</search>
	);
}

/** The text typed in a bar's search, whatever stands before it. */
export const BAR_INPUT =
	"h-full pointer-coarse:h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/60 max-sm:text-base";

/** Hands `node` to a caller's ref, whichever kind it is. */
function setRef<T>(ref: Ref<T> | undefined, node: T | null) {
	if (typeof ref === "function") {
		ref(node);
	} else if (ref) {
		ref.current = node;
	}
}

/**
 * Searches the list as it is typed. Escape empties it, then leaves it; Enter or ↓ goes on to what
 * was found, but on a phone, where Return only puts the keyboard away.
 */
function Search({
	value,
	onChange,
	placeholder,
	label = placeholder,
	count,
	shortcut,
	onGoToResults = focusListRow,
	onEscape,
	inputRef,
	tour,
}: {
	value: string;
	onChange: (text: string) => void;
	placeholder: string;
	/** Accessible name, when the placeholder alone would not say what is searched. */
	label?: string;
	/** How many things it found, while something is typed. */
	count?: ReactNode;
	/** The key that leads here, for a bar that is not the page's own. */
	shortcut?: ShortcutId;
	/** Goes on to what was found; says whether it went anywhere. */
	onGoToResults?: () => boolean;
	/** What Escape does, where one press both empties the field and goes back to the list. */
	onEscape?: () => void;
	inputRef?: Ref<HTMLInputElement>;
	tour?: TourTarget;
}) {
	const pinned = useContext(PinnedContext);
	const phone = usePhoneLayout();
	const input = useRef<HTMLInputElement>(null);
	const emptyThenLeave = () => {
		if (value === "") {
			input.current?.blur();
		} else {
			onChange("");
		}
	};
	const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
		if (e.key === "Escape") {
			e.preventDefault();
			// The page behind it has Escape for itself only once the field is left.
			e.stopPropagation();
			(onEscape ?? emptyThenLeave)();
		} else if (phone && e.key === "Enter") {
			e.currentTarget.blur();
		} else if ((e.key === "Enter" || e.key === "ArrowDown") && onGoToResults()) {
			e.preventDefault();
		}
	};
	return (
		<Field
			active={value !== ""}
			count={count}
			onClear={
				value === ""
					? undefined
					: () => {
							onChange("");
							input.current?.focus();
						}
			}
			{...(shortcut === undefined ? {} : { shortcut })}
			tour={tour}
		>
			<input
				ref={(node) => {
					input.current = node;
					setRef(inputRef, node);
				}}
				data-page-search={pinned || undefined}
				value={value}
				onChange={(e) => {
					onChange(e.target.value);
					goToStart(e.currentTarget);
				}}
				onKeyDown={onKeyDown}
				placeholder={placeholder}
				aria-label={label}
				spellCheck={false}
				enterKeyHint="search"
				className={BAR_INPUT}
			/>
		</Field>
	);
}

/** Puts the list the search `field` is over back at its start. */
export function goToStart(field: Element) {
	const bar = field.closest(`[${LIST_BAR_ATTRIBUTE}]`);
	if (bar) {
		showFromTop(bar);
	}
}

/** The rules a list is filtered by, in a card grown out of the button; a sheet on a phone. */
function Filter({
	open,
	onOpen,
	onClosed,
	lit,
	children,
}: {
	open: boolean;
	onOpen: (open: boolean) => void;
	/** The card has gone. */
	onClosed: () => void;
	/** While there are rules. */
	lit: boolean;
	children: ReactNode;
}) {
	const phone = usePhoneLayout();
	const look = cn(BAR_CONTROL, lit && "text-primary hover:text-primary aria-expanded:text-primary");
	if (phone) {
		return (
			<>
				<button
					type="button"
					aria-label="Filter"
					aria-expanded={open}
					className={look}
					onClick={() => onOpen(true)}
				>
					<ListFilter />
				</button>
				<FormSheet open={open} title="Filter" onClose={() => onOpen(false)} onClosed={onClosed}>
					{children}
				</FormSheet>
			</>
		);
	}
	return (
		<Popover
			open={open}
			onOpenChange={onOpen}
			onOpenChangeComplete={(opened) => !opened && onClosed()}
		>
			<PopoverTrigger render={<button type="button" className={look} />}>
				<ListFilter />
				<span className={BAR_WORD}>Filter</span>
			</PopoverTrigger>
			<GrowPopup align="end" initialFocus="[data-blank-value] input" className="w-[38rem] p-3">
				{children}
			</GrowPopup>
		</Popover>
	);
}

/** One of a few values a list is narrowed to, e.g. a device. */
function Only({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: string;
	options: readonly SelectOption[];
	onChange: (value: string) => void;
}) {
	return <Select bar label={label} value={value} options={options} onChange={onChange} />;
}

/** What the list is sorted by, at the bar's end. */
function Sort<K extends string>(props: {
	options: readonly SortOption<K>[];
	value: ListSort<K>;
	onChange: (sort: ListSort<K>) => void;
}) {
	return <SortMenu {...props} />;
}

/** Room between what stands at the bar's left and what stands at its right, in one with no search. */
function Space() {
	return <span className="flex-1" />;
}

ListBar.Field = Field;
ListBar.Search = Search;
ListBar.Filter = Filter;
ListBar.Only = Only;
ListBar.Sort = Sort;
ListBar.Space = Space;

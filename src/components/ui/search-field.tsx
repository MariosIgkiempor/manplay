import { Search, X } from "lucide-react";
import {
	type FocusEvent,
	type KeyboardEvent,
	type ReactNode,
	type Ref,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { KeyCap } from "#/components/search-field.tsx";
import { focusListRow } from "#/lib/keys.ts";
import { LEAVE_MOTION, type Motion, morphMotion, reducedMotion } from "#/lib/motion.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { useShortcutLabel } from "#/lib/use-shortcuts.ts";
import { cn } from "#/lib/utils.ts";

/** What is typed into a search field. Empty means no search is on. */
export type SearchQuery = string;

/** How many things a query found, shown at the field's end while it is on. */
export type ResultCount = number;

/**
 * Whether the field folds to its magnifier while unused (`icon`, for page headers short of room)
 * or always shows (`open`, for menus, pickers and lists).
 */
export type SearchFold = "icon" | "open";

/** How wide a folded field opens, as a CSS length. */
export type SearchWidth = `${number}rem` | `min(${string})`;

/** What Escape does next: empty the field, or (once it is empty) leave it. */
export type EscapeStep = "clear" | "leave";

/** Escape first empties the field, then leaves it; a second press still reaches the page. */
export function escapeStep(query: SearchQuery): EscapeStep {
	return query === "" ? "leave" : "clear";
}

/** Whether the field shows as a field rather than folded to its magnifier. */
export function searchShown(fold: SearchFold, focused: boolean, query: SearchQuery): boolean {
	return fold === "open" || focused || query !== "";
}

/** Which of the controls at the field's end are showing. */
export interface SearchTail {
	clear: boolean;
	count: boolean;
}

export function searchTail(query: SearchQuery, count: ResultCount | undefined): SearchTail {
	const on = query !== "";
	return { clear: on, count: on && count !== undefined };
}

/** A box on screen, as `getBoundingClientRect` gives it. */
export interface Box {
	left: number;
	width: number;
}

/**
 * The transform that lays the open field's frame over the folded button's box: the frame is
 * scaled from its right edge, where the folded button sits, so only its width changes.
 */
export function foldedFrame(folded: Box, field: Box): string {
	const shiftX = folded.left + folded.width - (field.left + field.width);
	const scaleX = field.width === 0 ? 1 : folded.width / field.width;
	return `translateX(${shiftX}px) scaleX(${scaleX})`;
}

type Frame = Keyframe & { transform?: string; opacity?: number };

/** Where each element is in a run still under way, read before the run is stopped. */
type Resume = Map<Element, { transform: string; opacity: number }>;

/**
 * Stops what is still running on `elements`, noting where each was, so a press that reverses the
 * field mid-way turns it round instead of jumping. The boxes are measured after this, untransformed.
 */
function stopRunning(elements: readonly Element[]): Resume {
	const resume: Resume = new Map();
	for (const element of elements) {
		const running = element.getAnimations();
		if (running.length > 0) {
			const now = getComputedStyle(element);
			resume.set(element, { transform: now.transform, opacity: Number(now.opacity) });
		}
	}
	for (const element of elements) {
		for (const animation of element.getAnimations()) {
			animation.cancel();
		}
	}
	return resume;
}

/** Plays `frames` on `element`, from where a stopped run left it if there was one. */
function play(element: Element, frames: Frame[], timing: Motion, resume: Resume) {
	const [first, ...rest] = frames;
	const was = resume.get(element);
	const from: Frame | undefined =
		was && first
			? {
					...first,
					...(first.transform === undefined ? {} : { transform: was.transform }),
					...(first.opacity === undefined ? {} : { opacity: was.opacity }),
				}
			: first;
	element.animate(from ? [from, ...rest] : rest, { ...timing, fill: "backwards" });
}

interface Parts {
	folded: HTMLButtonElement;
	foldedGlyph: SVGSVGElement;
	layer: HTMLDivElement;
	frame: HTMLDivElement;
	tint: HTMLDivElement;
	glyph: SVGSVGElement;
	row: HTMLDivElement;
}

/** Everything that moves, with the boxes it moves between, measured at rest. */
function measure(parts: Parts) {
	const resume = stopRunning([
		parts.layer,
		parts.frame,
		parts.tint,
		parts.glyph,
		parts.row,
		parts.folded,
	]);
	const field = parts.layer.getBoundingClientRect();
	const folded = parts.folded.getBoundingClientRect();
	const glyphShift =
		parts.foldedGlyph.getBoundingClientRect().left - parts.glyph.getBoundingClientRect().left;
	return { resume, foldedFrame: foldedFrame(folded, field), glyphShift };
}

/** The folded button turns into the field: its frame springs out of the button's box. */
function playOpen(parts: Parts) {
	const hovered = parts.folded.matches(":hover");
	const { resume, foldedFrame: from, glyphShift } = measure(parts);
	const morph = morphMotion();
	play(parts.frame, [{ transform: from }, { transform: "none" }], morph, resume);
	// The field's backing hides what it grows over; it comes in as it grows, never as an empty box.
	play(parts.layer, [{ opacity: 0 }, { opacity: 1 }], LEAVE_MOTION, resume);
	play(parts.tint, [{ opacity: hovered ? 1 : 0 }, { opacity: 0 }], LEAVE_MOTION, resume);
	play(
		parts.glyph,
		[{ transform: `translateX(${glyphShift}px)` }, { transform: "none" }],
		morph,
		resume,
	);
	play(
		parts.row,
		[
			{ opacity: 0, transform: `translateX(${glyphShift / 3}px)` },
			{ opacity: 0, offset: 0.12 },
			{ opacity: 1, transform: "none" },
		],
		morph,
		resume,
	);
	play(parts.folded, [{ opacity: 1 }, { opacity: 0 }], LEAVE_MOTION, resume);
}

/** The field folds back into its button, fading as it shrinks; the button lands with a wobble. */
function playClose(parts: Parts) {
	const { resume, foldedFrame: to, glyphShift } = measure(parts);
	play(parts.frame, [{ transform: "none" }, { transform: to }], LEAVE_MOTION, resume);
	play(parts.layer, [{ opacity: 1 }, { opacity: 0 }], LEAVE_MOTION, resume);
	play(
		parts.glyph,
		[{ transform: "none" }, { transform: `translateX(${glyphShift}px)` }],
		LEAVE_MOTION,
		resume,
	);
	play(
		parts.row,
		[{ opacity: 1 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }],
		LEAVE_MOTION,
		resume,
	);
	play(
		parts.folded,
		[
			{ opacity: 0, transform: "scale(0.8)" },
			{ opacity: 1, transform: "none" },
		],
		morphMotion(),
		resume,
	);
}

/** The parts that move as the field opens and folds, and the effect that moves them. */
function useFoldMotion(shown: boolean, folds: boolean) {
	const refs = {
		folded: useRef<HTMLButtonElement>(null),
		foldedGlyph: useRef<SVGSVGElement>(null),
		layer: useRef<HTMLDivElement>(null),
		frame: useRef<HTMLDivElement>(null),
		tint: useRef<HTMLDivElement>(null),
		glyph: useRef<SVGSVGElement>(null),
		row: useRef<HTMLDivElement>(null),
	};
	const wasShown = useRef(shown);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the refs are stable; only a change of state moves anything.
	useLayoutEffect(() => {
		if (wasShown.current === shown) {
			return;
		}
		wasShown.current = shown;
		const parts = {
			folded: refs.folded.current,
			foldedGlyph: refs.foldedGlyph.current,
			layer: refs.layer.current,
			frame: refs.frame.current,
			tint: refs.tint.current,
			glyph: refs.glyph.current,
			row: refs.row.current,
		};
		if (!folds || reducedMotion() || Object.values(parts).some((part) => part === null)) {
			return;
		}
		(shown ? playOpen : playClose)(parts as Parts);
	}, [shown, folds]);
	return refs;
}

/** Escape empties the field, then leaves it; Enter or ↓ goes on to what was found. */
function searchKeys(
	value: SearchQuery,
	onChange: (query: SearchQuery) => void,
	onGoToResults: () => boolean,
	onEscapeEmpty: (() => void) | undefined,
) {
	return (e: KeyboardEvent<HTMLInputElement>) => {
		if (e.key === "Escape") {
			e.preventDefault();
			e.stopPropagation();
			if (escapeStep(value) === "clear") {
				onChange("");
			} else if (onEscapeEmpty) {
				onEscapeEmpty();
			} else {
				e.currentTarget.blur();
			}
		} else if ((e.key === "Enter" || e.key === "ArrowDown") && onGoToResults()) {
			e.preventDefault();
		}
	};
}

/** The count and the clear button at the field's end; both keep their room, so nothing shifts. */
function SearchEnd({
	tail,
	count,
	onClear,
}: {
	tail: SearchTail;
	count: ResultCount | undefined;
	onClear: () => void;
}) {
	return (
		<>
			{count !== undefined && (
				<span
					aria-live="polite"
					className={cn(
						"shrink-0 text-muted-foreground text-xs tabular-nums transition-[opacity,scale]",
						tail.count ? "motion-pop" : "motion-leave scale-75 opacity-0",
					)}
				>
					{count}
				</span>
			)}
			<button
				type="button"
				aria-label="Clear search"
				aria-hidden={!tail.clear || undefined}
				tabIndex={tail.clear ? 0 : -1}
				className={cn(
					"touch-target grid size-5 shrink-0 place-items-center rounded text-muted-foreground transition-[opacity,scale] hover:bg-muted hover:text-foreground",
					tail.clear ? "motion-pop" : "pointer-events-none motion-leave scale-50 opacity-0",
				)}
				// Keeps the cursor in the field, so the press does not fold it first.
				onMouseDown={(e) => e.preventDefault()}
				onClick={onClear}
			>
				<X className="size-3.5" />
			</button>
		</>
	);
}

/** The magnifier, and the key that opens the field, that the field folds back into. */
function FoldedButton({
	parts,
	name,
	shortcut,
	shown,
	onOpen,
}: {
	parts: ReturnType<typeof useFoldMotion>;
	name: string;
	shortcut: string | null;
	shown: boolean;
	onOpen: () => void;
}) {
	const phone = usePhoneLayout();
	return (
		<button
			ref={parts.folded}
			type="button"
			aria-label={shortcut && !phone ? `${name} (${shortcut})` : name}
			aria-hidden={shown || undefined}
			tabIndex={shown ? -1 : 0}
			className={cn(
				"touch-target flex h-full items-center gap-1.5 rounded-md px-2 text-muted-foreground hover:bg-muted hover:text-foreground",
				shown && "pointer-events-none opacity-0",
			)}
			onClick={onOpen}
		>
			<Search ref={parts.foldedGlyph} className="size-3.5 shrink-0" />
			{shortcut && <KeyCap>{shortcut}</KeyCap>}
		</button>
	);
}

/** Hands `node` to a caller's ref, whichever kind it is. */
function setRef<T>(ref: Ref<T> | undefined, node: T | null) {
	if (typeof ref === "function") {
		ref(node);
	} else if (ref) {
		ref.current = node;
	}
}

/** Props of `SearchField`. */
export interface SearchFieldProps {
	value: SearchQuery;
	onChange: (query: SearchQuery) => void;
	placeholder: string;
	/** Accessible name, when the placeholder alone would not say what is searched. */
	label?: string;
	fold?: SearchFold;
	/** Whether ⌘F or / puts the cursor here (the page's own search). Shows the key when folded. */
	pageSearch?: boolean;
	/** How many things the query found; shown at the field's end while a query is on. */
	count?: ResultCount;
	/** Enter or ↓: go on to what was found. Says whether it went anywhere. */
	onGoToResults?: () => boolean;
	/** Escape on an empty field, e.g. to close the menu the field is in. Leaves the field by default. */
	onEscapeEmpty?: () => void;
	/** How wide a folded field opens. */
	openWidth?: SearchWidth;
	inputRef?: Ref<HTMLInputElement>;
	/** Controls after the field, e.g. a sort menu. */
	trailing?: ReactNode;
	className?: string;
}

/**
 * The one search field. With `fold="icon"` it rests as a magnifier and the key that opens it; a
 * press or the key turns the magnifier into the field. The field is laid out once, over the room
 * beside the button, and grows out of the button with transforms, so nothing around it moves and
 * the text never stretches. Escape empties it, then leaves it.
 */
export function SearchField({
	value,
	onChange,
	placeholder,
	label,
	fold = "icon",
	pageSearch = true,
	count,
	onGoToResults = focusListRow,
	onEscapeEmpty,
	openWidth = "16rem",
	inputRef,
	trailing,
	className,
}: SearchFieldProps) {
	const [focused, setFocused] = useState(false);
	const shown = searchShown(fold, focused, value);
	const name = label ?? placeholder;
	const pageKey = useShortcutLabel("pageSearch");
	const shortcut = pageSearch ? pageKey : null;
	const folds = fold === "icon";
	const input = useRef<HTMLInputElement>(null);
	const parts = useFoldMotion(shown, folds);
	const onBlur = (e: FocusEvent) => {
		if (!e.currentTarget.contains(e.relatedTarget)) {
			setFocused(false);
		}
	};
	const keepInput = (node: HTMLInputElement | null) => {
		input.current = node;
		setRef(inputRef, node);
	};

	return (
		<div
			className={cn(
				"flex h-8 min-w-0 items-center gap-1 max-sm:gap-2",
				folds ? "ml-auto" : "flex-1",
				className,
			)}
		>
			<search
				data-open={shown}
				className={cn("relative h-full min-w-0", folds ? "shrink-0" : "flex-1")}
				// The folded button gives way to the field on a press, not on focus, so tabbing past it
				// leaves the field folded.
				onFocus={(e) => {
					if ((e.target as EventTarget) !== parts.folded.current) {
						setFocused(true);
					}
				}}
				onBlur={onBlur}
			>
				{folds && (
					<FoldedButton
						parts={parts}
						name={name}
						shortcut={shortcut}
						shown={shown}
						onOpen={() => input.current?.focus()}
					/>
				)}
				<div
					ref={parts.layer}
					className={cn(
						"h-full",
						folds && "absolute inset-y-0 right-0 z-10",
						folds && !shown && "pointer-events-none opacity-0",
					)}
					style={folds ? { width: openWidth } : undefined}
				>
					{/* The frame alone scales; what is in it only moves, so the text never stretches. */}
					<div
						ref={parts.frame}
						aria-hidden
						className={cn("absolute inset-0 origin-right rounded-md", folds && "bg-background")}
					>
						<div ref={parts.tint} className="absolute inset-0 rounded-md bg-muted opacity-0" />
					</div>
					<div className="relative flex h-full min-w-0 cursor-text items-center gap-1.5 px-2">
						<Search
							ref={parts.glyph}
							className={cn(
								"size-3.5 shrink-0",
								value === "" ? "text-muted-foreground/70" : "text-primary",
							)}
						/>
						<div ref={parts.row} className="flex h-full min-w-0 flex-1 items-center gap-1">
							<input
								ref={keepInput}
								data-page-search={pageSearch ? true : undefined}
								value={value}
								tabIndex={shown ? 0 : -1}
								onChange={(e) => onChange(e.target.value)}
								onKeyDown={searchKeys(value, onChange, onGoToResults, onEscapeEmpty)}
								enterKeyHint="search"
								placeholder={placeholder}
								aria-label={name}
								spellCheck={false}
								className="h-full pointer-coarse:h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
							/>
							<SearchEnd
								tail={searchTail(value, count)}
								count={count}
								onClear={() => {
									onChange("");
									input.current?.focus();
								}}
							/>
						</div>
					</div>
				</div>
			</search>
			{trailing}
		</div>
	);
}

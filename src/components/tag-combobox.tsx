import { GripVertical, X } from "lucide-react";
import {
	type ClipboardEvent,
	type KeyboardEvent,
	type PointerEvent,
	type RefObject,
	useCallback,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { paneOf } from "#/lib/active-pane.ts";
import { foldText } from "#/lib/compare-text.ts";
import {
	DROP_HOLD,
	type DragPayload,
	startDrag,
	useCarried,
	useDragPayload,
	useDropAim,
	useDropZone,
} from "#/lib/drag-drop.ts";
import { laidOutRect, useListMotion } from "#/lib/list-motion.ts";
import { popMotion, reducedMotion } from "#/lib/motion.ts";
import { joinNames, splitNames } from "#/lib/names.ts";
import { movesToward, placeKey, previewOrder, type Side } from "#/lib/sidebar-order.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

export interface ComboOption {
	value: string;
	count?: number;
}

const MAX_SHOWN = 8;

/**
 * Searchable pick list over values already in the library. Free text is allowed. With `multi`,
 * each pick becomes a chip and the value is stored as `A; B` (see `names.ts`).
 */
export function TagCombobox({
	id,
	value,
	options,
	multi,
	placeholder,
	touched,
	onChange,
	className,
}: {
	id: string;
	value: string;
	options: readonly ComboOption[];
	multi: boolean;
	placeholder: string;
	touched: boolean;
	onChange: (value: string) => void;
	className?: string;
}) {
	const listId = useId();
	const phone = usePhoneLayout();
	const [text, setText] = useState("");
	const [open, setOpen] = useState(false);
	// Single-value fields start with nothing highlighted, so Enter keeps what was typed.
	const idle = multi ? 0 : -1;
	const [active, setActive] = useState(idle);
	// Cmd+A on an empty name list "selects" every name, so copy, cut and paste act on all of them.
	const [allSelected, setAllSelected] = useState(false);
	const chips = useMemo(() => (multi ? splitNames(value) : []), [multi, value]);
	// What Escape puts back, and whether leaving after it drops the text typed.
	const valueAtFocus = useRef(value);
	const dropTyped = useRef(false);

	const matches = useMemo(() => {
		const chosen = new Set(chips.map((c) => c.toLowerCase()));
		const typed = foldText(text.trim());
		return options
			.filter((o) => !chosen.has(o.value.toLowerCase()))
			.filter((o) => typed === "" || foldText(o.value).includes(typed))
			.slice(0, MAX_SHOWN);
	}, [options, chips, text]);
	const typedNew = text.trim();
	const canAdd =
		typedNew !== "" && !options.some((o) => o.value.toLowerCase() === typedNew.toLowerCase());
	const rows: ComboOption[] = canAdd ? [...matches, { value: typedNew }] : matches;

	/**
	 * The name that text never picked stands for as the field is left. On a phone, where ✓ leaves
	 * it, part of a known name was a search for it; only a name like no other is a new one.
	 */
	const nameLeft = () => {
		const known = options.find((o) => foldText(o.value) === foldText(typedNew));
		return phone && matches.length > 0 ? (known?.value ?? "") : typedNew;
	};

	const commit = (picked: string) => {
		const name = picked.trim();
		if (name === "") {
			return;
		}
		if (multi) {
			if (!chips.some((c) => c.toLowerCase() === name.toLowerCase())) {
				onChange(joinNames([...chips, name]));
			}
		} else {
			onChange(name);
		}
		setText("");
		setActive(idle);
		setOpen(multi);
	};
	/** Moves the name at `from` to position `to`; the first name is the primary one. */
	const reorder = (from: number, to: number) => {
		if (from === to || to < 0 || to >= chips.length) {
			return;
		}
		const next = [...chips];
		const [moved] = next.splice(from, 1);
		if (moved !== undefined) {
			next.splice(to, 0, moved);
			onChange(joinNames(next));
		}
	};
	/** Puts the dragged name `moved` on `side` of `target`. */
	const place = (moved: string, target: string, side: Side) =>
		onChange(joinNames(placeKey(chips, moved, target, side)));
	const { shown, carriedName } = useChipDrag(id, chips);
	// Added, removed and moved names slide into their places; split parts fly out of the name.
	const rowRef = useRef<HTMLDivElement | null>(null);
	const moveChips = useListMotion();
	const chipsRef = useCallback(
		(row: HTMLDivElement | null) => {
			rowRef.current = row;
			return moveChips(row);
		},
		[moveChips],
	);
	useSplitFlight(rowRef, chips);
	const removeChip = (name: string) => onChange(joinNames(chips.filter((c) => c !== name)));

	/** Cmd+C / Cmd+X with no text selected copy every name (`A; B`), as typed into the field. */
	const onCopy = (ev: ClipboardEvent<HTMLInputElement>, cut: boolean) => {
		const input = ev.currentTarget;
		const hasSelection = input.selectionStart !== input.selectionEnd;
		if (!multi || hasSelection || chips.length === 0) {
			return;
		}
		ev.preventDefault();
		ev.clipboardData.setData("text/plain", value);
		if (cut) {
			setAllSelected(false);
			onChange("");
		}
	};
	/** Pasted names (split on `;` and new lines) join the list; after Cmd+A they replace it. */
	const onPaste = (ev: ClipboardEvent<HTMLInputElement>) => {
		const pasted = ev.clipboardData.getData("text/plain");
		if (!multi || (!allSelected && !/[;\n]/.test(pasted))) {
			return; // a plain word pastes into the text box as usual
		}
		ev.preventDefault();
		const names = splitNames(pasted.replace(/\r?\n/g, ";"));
		const base = allSelected ? [] : chips;
		const merged = [...base];
		for (const n of names) {
			if (!merged.some((m) => m.toLowerCase() === n.toLowerCase())) {
				merged.push(n);
			}
		}
		setAllSelected(false);
		onChange(joinNames(merged));
	};

	const move = (step: number) => {
		setOpen(true);
		setActive((a) => {
			if (rows.length === 0) {
				return idle;
			}
			if (a < 0) {
				return step > 0 ? 0 : rows.length - 1;
			}
			return (a + step + rows.length) % rows.length;
		});
	};
	const confirm = (ev: KeyboardEvent) => {
		const highlighted = open ? rows[active]?.value : undefined;
		if (!multi && highlighted === undefined) {
			setOpen(false);
			return;
		}
		const next = highlighted ?? typedNew;
		if (next !== "" && (multi || open)) {
			ev.preventDefault();
			ev.stopPropagation();
			commit(next);
		}
	};
	/** Keys that act on the whole name list (Cmd+A, then Backspace). True when handled. */
	const listKey = (ev: KeyboardEvent) => {
		if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "a" && multi && text === "") {
			ev.preventDefault();
			setAllSelected(chips.length > 0);
			return true;
		}
		if (allSelected && (ev.key === "Backspace" || ev.key === "Delete")) {
			ev.preventDefault();
			setAllSelected(false);
			onChange("");
			return true;
		}
		return false;
	};
	/**
	 * Escape: the field goes back to what it held as it was entered, and what was typed is dropped.
	 * The key goes on, and leaving the field is the key router's. Outside the side panel (a filter's
	 * popover, a page) a first Escape only closes the list of names.
	 */
	const revert = () => {
		dropTyped.current = true;
		setText("");
		if (value !== valueAtFocus.current) {
			onChange(valueAtFocus.current);
		}
	};
	const edgeKey = (ev: KeyboardEvent) => {
		if (listKey(ev)) {
			return;
		}
		if (ev.key === "Backspace" && multi && text === "" && chips.length > 0) {
			removeChip(chips[chips.length - 1] ?? "");
		} else if (ev.key === "Escape" && open && rows.length > 0 && paneOf(ev.target) !== "panel") {
			ev.stopPropagation();
			setOpen(false);
		} else if (ev.key === "Escape") {
			revert();
		}
	};
	const onKeyDown = (ev: KeyboardEvent<HTMLInputElement>) => {
		const arrow = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
		if (arrow !== undefined) {
			ev.preventDefault();
			move(arrow);
		} else if (
			// Cmd+Enter is left alone: it saves the editor.
			(ev.key === "Enter" && !ev.metaKey && !ev.ctrlKey) ||
			(multi && (ev.key === ";" || ev.key === ","))
		) {
			confirm(ev);
		} else {
			edgeKey(ev);
		}
	};

	return (
		<div className="relative">
			<div
				ref={chipsRef}
				{...DROP_HOLD}
				className={cn(
					"flex min-h-8 flex-wrap items-center gap-1 pointer-coarse:gap-y-0 rounded-lg border border-input bg-transparent px-1.5 py-1 pointer-coarse:py-0 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30",
					className,
					touched && "border-primary/60 bg-primary/5 dark:bg-primary/10",
				)}
			>
				{shown.map((c) => (
					<Chip
						key={c}
						name={c}
						field={id}
						order={shown}
						selected={allSelected}
						carried={carriedName === c}
						onPlace={place}
						onNudge={(step) => reorder(chips.indexOf(c), chips.indexOf(c) + step)}
						onRemove={() => removeChip(c)}
					/>
				))}
				<input
					id={id}
					role="combobox"
					aria-expanded={open}
					aria-controls={listId}
					aria-autocomplete="list"
					autoComplete="off"
					value={multi ? text : text || value}
					placeholder={chips.length === 0 ? placeholder : ""}
					onChange={(e) => {
						setText(e.target.value);
						setActive(idle);
						setAllSelected(false);
						setOpen(true);
						if (!multi) {
							onChange(e.target.value);
						}
					}}
					onFocus={() => {
						valueAtFocus.current = value;
						dropTyped.current = false;
						setOpen(true);
					}}
					onBlur={() => {
						if (multi && !dropTyped.current) {
							commit(nameLeft());
						}
						setText("");
						setAllSelected(false);
						setOpen(false);
					}}
					onKeyDown={onKeyDown}
					onCopy={(e) => onCopy(e, false)}
					onCut={(e) => onCopy(e, true)}
					onPaste={onPaste}
					className={cn(
						"h-6 pointer-coarse:h-11 min-w-6 pointer-coarse:min-w-4 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground",
						// In line with the fields that hold no chips.
						chips.length === 0 && "pointer-coarse:px-0",
					)}
				/>
			</div>
			{open && rows.length > 0 && (
				<div
					id={listId}
					role="listbox"
					// A finger's pushes the fields under it down: an iPhone's keyboard skips covered ones.
					className="card-surface absolute pointer-coarse:static z-20 mt-1 max-h-56 w-full overflow-y-auto p-1"
				>
					{rows.map((o, i) => (
						<div
							key={`${o.value}-${o.count === undefined ? "new" : "known"}`}
							role="option"
							tabIndex={-1}
							aria-selected={i === active}
							// Mouse down, not click: the input must not lose focus first.
							onMouseDown={(e) => {
								e.preventDefault();
								commit(o.value);
							}}
							onMouseEnter={() => setActive(i)}
							className={cn(
								"flex pointer-coarse:min-h-11 cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-sm",
								i === active && "bg-muted",
							)}
						>
							<span className="truncate">
								{o.count === undefined ? `Add “${o.value}”` : o.value}
							</span>
							{o.count !== undefined && (
								<span className="shrink-0 text-muted-foreground text-xs">{o.count}</span>
							)}
						</div>
					))}
				</div>
			)}
		</div>
	);
}

/** The name of `field` being dragged, if any: `null` for anything else being dragged. */
const chipOf = (payload: DragPayload | null, field: string) =>
	payload?.type === "chip" && payload.field === field ? payload.name : null;

/**
 * The names of `field` as they show while one is dragged: the others make room for it where it
 * would go. `carriedName` is the dragged one, dimmed in its new place.
 */
export function useChipDrag(field: string, chips: readonly string[]) {
	const moving = chipOf(useDragPayload(), field);
	const carriedName = chipOf(useCarried(), field);
	const aim = useDropAim();
	return { shown: previewOrder(chips, (c) => c, field, moving, aim?.place), carriedName };
}

/** Names say nothing as they are dragged over each other: the field shows them in their new order. */
const QUIET_MOVE = { accepts: true, verb: "" } as const;

/**
 * What makes a chip one of a row of names put in order by hand: dragged among its field's names,
 * or moved one place with Alt+←/→. Spread on the chip's element.
 */
export function useReorderableChip({
	name,
	field,
	order,
	carried,
	onPlace,
	onNudge,
	byTouch = false,
}: {
	name: string;
	/** The field the chip is in; it moves only among that field's names. */
	field: string;
	/** The field's names as drawn now, a dragged one already in its new place. */
	order: readonly string[];
	/** Picked up and being moved: it stays dim where it would land. */
	carried: boolean;
	/** Puts the dragged name `moved` on `side` of this one. */
	onPlace: (moved: string, target: string, side: Side) => void;
	onNudge: (step: number) => void;
	/** A finger moves it too: for a chip with `touch-none`. */
	byTouch?: boolean;
}) {
	const ref = useDropZone({
		aim: (payload, _down, across) => {
			if (payload.type !== "chip" || payload.field !== field) {
				return null;
			}
			if (payload.name === name) {
				return "hold";
			}
			const side: Side = across < 0.5 ? "before" : "after";
			if (!movesToward(order, payload.name, name, side)) {
				return "hold";
			}
			return {
				side,
				mark: "none",
				verdict: QUIET_MOVE,
				place: { list: field, target: name, side },
			};
		},
		drop: (payload, side) => {
			if (payload.type === "chip" && side !== "into") {
				onPlace(payload.name, name, side);
			}
			return "origin";
		},
	});
	return {
		ref,
		"data-chip": name,
		"data-carried": carried,
		// Focusable so Alt+←/→ can reorder without a mouse.
		tabIndex: 0,
		"data-hint": "Drag, or press Alt and an arrow key, to reorder",
		onPointerDown: (e: PointerEvent<HTMLElement>) =>
			startDrag(e, {
				origin: e.currentTarget,
				face: e.currentTarget,
				byTouch,
				payload: () => ({ type: "chip", field, name }),
			}),
		onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
			if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
				e.preventDefault();
				onNudge(e.key === "ArrowLeft" ? -1 : 1);
			}
		},
	};
}

function Chip({
	name,
	field,
	order,
	selected,
	carried,
	onPlace,
	onNudge,
	onRemove,
}: {
	name: string;
	field: string;
	order: readonly string[];
	selected: boolean;
	carried: boolean;
	onPlace: (moved: string, target: string, side: Side) => void;
	onNudge: (step: number) => void;
	onRemove: () => void;
}) {
	const reorderable = useReorderableChip({ name, field, order, carried, onPlace, onNudge });
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: draggable chip; Alt+arrows reorder from the keyboard
		<span
			{...reorderable}
			className={cn(
				"flex pointer-coarse:my-1 pointer-coarse:h-9 max-w-full cursor-grab items-center gap-0.5 rounded-md bg-secondary py-0.5 pr-0.5 pl-0.5 text-secondary-foreground pointer-coarse:text-sm text-xs outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring",
				selected && "bg-primary text-primary-foreground",
			)}
		>
			<GripVertical className="size-3 shrink-0 text-muted-foreground/60" />
			<span className="truncate">{name}</span>
			<button
				type="button"
				aria-label={`Remove ${name}`}
				onClick={onRemove}
				className="touch-target rounded-md p-0.5 pointer-coarse:p-2 text-muted-foreground hover:bg-background hover:text-foreground"
			>
				<X className="size-3" />
			</button>
		</span>
	);
}

/** Where a name split into several parts was: the one name that went as two or more came. */
function splitFrom(
	before: ReadonlyMap<string, DOMRect>,
	after: ReadonlyMap<string, unknown>,
): { from: DOMRect; parts: string[] } | null {
	const gone = [...before.keys()].filter((name) => !after.has(name));
	const parts = [...after.keys()].filter((name) => !before.has(name));
	const from = gone.length === 1 ? before.get(gone[0] ?? "") : undefined;
	return from !== undefined && parts.length > 1 ? { from, parts } : null;
}

/** Each part flies from `from` to where it is laid out. */
function flyOut(parts: readonly { element: HTMLElement; box: DOMRect }[], from: DOMRect) {
	for (const { element, box } of parts) {
		const by = `${from.left - box.left}px ${from.top - box.top}px`;
		element.animate([{ translate: by }, { translate: "0 0" }], popMotion());
	}
}

/**
 * A name split into several (`A & B` into `A` and `B`): the parts fly out of where the name was
 * to their own places, as it fades.
 */
function useSplitFlight(row: RefObject<HTMLDivElement | null>, chips: readonly string[]) {
	const last = useRef(new Map<string, DOMRect>());
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs again each time the names change
	useLayoutEffect(() => {
		const now = new Map<string, { element: HTMLElement; box: DOMRect }>();
		for (const element of row.current?.querySelectorAll<HTMLElement>("[data-chip]") ?? []) {
			now.set(element.getAttribute("data-chip") ?? "", { element, box: laidOutRect(element) });
		}
		const split = splitFrom(last.current, now);
		if (split !== null && !reducedMotion()) {
			flyOut(
				split.parts.flatMap((part) => now.get(part) ?? []),
				split.from,
			);
		}
		last.current = new Map([...now].map(([name, chip]) => [name, chip.box]));
	}, [row, chips]);
}

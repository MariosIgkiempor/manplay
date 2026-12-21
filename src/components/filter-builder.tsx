import { useQuery } from "@tanstack/react-query";
import {
	AudioWaveform,
	Ban,
	Calendar1,
	CalendarClock,
	CalendarDays,
	CalendarRange,
	CircleArrowDown,
	Disc3,
	GripVertical,
	ListMusic,
	type LucideIcon,
	Metronome,
	Music,
	Plus,
	Shapes,
	Tag as TagIcon,
	TagX,
	User,
	X,
} from "lucide-react";
import * as React from "react";
import {
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { Picker, type PickerOption } from "#/components/picker.tsx";
import { SubtagsButton } from "#/components/subtags-toggle.tsx";
import {
	type ComboOption,
	TagCombobox,
	useChipDrag,
	useReorderableChip,
} from "#/components/tag-combobox.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { DateField } from "#/components/ui/date-field.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Select } from "#/components/ui/select.tsx";
import { type AddedRule, listTags, type RuleRow } from "#/lib/api.ts";
import { foldText } from "#/lib/compare-text.ts";
import {
	type DragPayload,
	startDrag,
	useCarried,
	useDragPayload,
	useDropAim,
	useDropZone,
} from "#/lib/drag-drop.ts";
import {
	type AddedRow,
	FIELDS,
	type FieldId,
	type Match,
	NAMES_OF,
	type NamesField,
	type NamesRow,
	NEW_ROW,
	placeOf,
	type RangeRow,
	type TagMatch,
	type TagsRow,
	withField,
	withTest,
} from "#/lib/filter-rules.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { camelot, normalizeKey } from "#/lib/musical-key.ts";
import { joinNames, splitNames } from "#/lib/names.ts";
import { useAnalysisSettings, useTracks } from "#/lib/queries.ts";
import { isRuleRow, type SearchOnlyRow, searchRowParts } from "#/lib/search.ts";
import { movesToward, placeKey, previewOrder, type Side } from "#/lib/sidebar-order.ts";
import {
	dateInput,
	fromDateInput,
	isUnknownTag,
	type Part,
	PLAIN_WORDING,
	setTagReach,
	tagReachIn,
	type Wording,
} from "#/lib/smart-rules.ts";
import { hasSubtags, TAG_SEP, tagLeaf } from "#/lib/tag-tree.ts";
import { useTouch } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

/** A row the builder can show: one a smart playlist stores, or one only a search has. */
export type FilterRow = RuleRow | SearchOnlyRow;

// ---- how rows look, in the builder, the rules sentence and the search chips -----------

/** The icon and colour each field's words are drawn in. */
export const FIELD_LOOK: Record<FieldId, { icon: LucideIcon; text: string }> = {
	tag: { icon: TagIcon, text: "text-primary" },
	artist: { icon: User, text: "text-foreground" },
	album: { icon: Disc3, text: "text-foreground" },
	genre: { icon: Shapes, text: "text-foreground" },
	key: { icon: Music, text: "text-foreground" },
	bpm: { icon: Metronome, text: "text-success" },
	year: { icon: CalendarDays, text: "text-success" },
	added: { icon: CalendarClock, text: "text-warning" },
	analysis: { icon: AudioWaveform, text: "text-foreground" },
};

/** The look of tags a row asks for, or a song must not have. */
export const TAG_LOOK: Record<TagMatch, { icon: LucideIcon; text: string; chip: string }> = {
	all: { icon: TagIcon, text: "text-primary", chip: "bg-primary/15" },
	any: { icon: TagIcon, text: "text-primary", chip: "bg-primary/15" },
	none: { icon: Ban, text: "text-destructive", chip: "bg-destructive/15 text-destructive" },
};

/** Icons of the rows only a search has. */
const SEARCH_ONLY_ICON: Record<SearchOnlyRow["kind"], LucideIcon> = {
	songs: Music,
	playlists: ListMusic,
	onDevice: CircleArrowDown,
};

/** The icon a row's chip or line starts with. */
export function rowIcon(row: FilterRow): LucideIcon {
	if (!isRuleRow(row)) {
		return SEARCH_ONLY_ICON[row.kind];
	}
	if (row.kind === "tags") {
		return TAG_LOOK[row.match].icon;
	}
	return row.kind === "empty" && row.field === "tags" && row.empty
		? TagX
		: FIELD_LOOK[placeOf(row).field].icon;
}

export const DEVICE_ONLY_NOTE =
	"Counted when a song reached this device, so other devices may list different songs.";

/** Keys as the user writes them: Camelot (`8A`) or musical (`Am`). */
export function useWording(): Wording {
	const camelotKeys = (useAnalysisSettings().data?.keyFormat ?? "camelot") === "camelot";
	return useMemo(
		() => ({
			...PLAIN_WORDING,
			key: camelotKeys ? (key: string) => camelot(key) ?? key : (key: string) => key,
		}),
		[camelotKeys],
	);
}

const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A row's words as a chip shows them: the first one capitalised, tags by their last level. */
export function RowWords({ row, wording }: { row: FilterRow; wording: Wording }) {
	const parts = searchRowParts(row, wording);
	return parts.map((p, i) => (
		// biome-ignore lint/suspicious/noArrayIndexKey: the words are rebuilt whole
		<React.Fragment key={i}>
			{"tag" in p ? (
				<TagName name={p.tag} label={ruleTagText(p)} className="min-w-0" />
			) : i === 0 ? (
				upperFirst(p.text)
			) : (
				p.text
			)}
		</React.Fragment>
	));
}

function ruleTagText(p: Extract<Part, { tag: string }>): string {
	const label = isUnknownTag(p.tag) ? "Unknown tag" : tagLeaf(p.tag);
	return p.reach === "tagOnly" ? `${label} (no subtags)` : label;
}

// ---- value controls ----------------------------------------------------------------

/** A tag path with its parents quiet: Genre › **House**. */
export function TagPath({ name }: { name: string }) {
	if (isUnknownTag(name)) {
		return (
			<span
				className="min-w-0 truncate text-muted-foreground italic"
				data-hint="Not a tag on this device"
			>
				Unknown tag
			</span>
		);
	}
	const parts = name.split(TAG_SEP);
	const leaf = parts.pop();
	return (
		<TagName
			name={name}
			className="min-w-0"
			label={
				<>
					{parts.map((p) => (
						<span key={p} className="text-muted-foreground">
							{p} ›{" "}
						</span>
					))}
					{leaf}
				</>
			}
		/>
	);
}

/** A tag of a tag row, put in order among the row's tags by dragging it or with Alt+←/→. */
function RuleTagChip({
	children,
	className,
	...reorder
}: Parameters<typeof useReorderableChip>[0] & { children: ReactNode; className: string }) {
	const reorderable = useReorderableChip(reorder);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: draggable chip; Alt+arrows reorder from the keyboard
		<span
			{...reorderable}
			className={cn(
				"inline-flex max-w-full cursor-grab items-center gap-0.5 rounded-md py-0.5 pr-0.5 pl-2 text-sm outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11 max-sm:rounded-full max-sm:py-0 max-sm:pl-3.5",
				className,
			)}
		>
			{children}
		</span>
	);
}

/** A chip's own button, as big as a finger needs on a phone. */
const CHIP_BUTTON =
	"max-sm:grid max-sm:size-11 max-sm:place-items-center max-sm:rounded-full max-sm:p-0 max-sm:[&_svg]:size-4";

const MAX_MATCHES = 8;
const ARROWS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

/**
 * A tag row's tags, picked from the library's own tags (a typo would silently match nothing, so
 * there is no free text). A tag with subtags has a button to leave their songs out.
 */
function TagPicker({
	row,
	onChange,
	autoFocus,
}: {
	row: TagsRow;
	onChange: (row: TagsRow) => void;
	autoFocus: boolean;
}) {
	const listId = useId();
	const tags = useQuery({ queryKey: ["tags"], queryFn: listTags });
	const [text, setText] = useState("");
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);
	const look = TAG_LOOK[row.match];
	const needle = foldText(text.trim());
	const taken = new Set(row.tags.map((t) => t.toLowerCase()));
	const matches = (tags.data ?? [])
		.filter((t) => t.trackCount > 0 && !taken.has(t.name.toLowerCase()))
		.filter((t) => needle === "" || foldText(t.name).includes(needle))
		.slice(0, MAX_MATCHES);
	const add = (name: string) => {
		onChange({ ...row, tags: [...row.tags, name] });
		setText("");
		setActive(0);
	};
	const remove = (name: string) =>
		onChange({
			...row,
			tags: row.tags.filter((t) => t !== name),
			tagOnly: row.tagOnly.filter((t) => t !== name),
		});
	const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
		const arrow = ARROWS[e.key];
		if (arrow !== undefined) {
			e.preventDefault();
			setOpen(true);
			setActive((i) => (matches.length === 0 ? 0 : (i + arrow + matches.length) % matches.length));
		} else if (e.key === "Enter" && open && matches[active]) {
			e.preventDefault();
			add(matches[active].name);
		} else if (e.key === "Backspace" && text === "" && row.tags.length > 0) {
			remove(row.tags[row.tags.length - 1] ?? "");
		} else if (e.key === "Escape" && open) {
			e.stopPropagation();
			setOpen(false);
		}
	};
	const join = row.match === "all" ? "and" : "or";
	// The tags' order names a smart playlist, so it is the user's to set.
	const chipField = useId();
	const { shown, carriedName } = useChipDrag(chipField, row.tags);
	const place = (moved: string, target: string, side: Side) =>
		onChange({ ...row, tags: placeKey(row.tags, moved, target, side) });
	const nudge = (name: string, step: number) => {
		const at = row.tags.indexOf(name);
		const target = row.tags[at + step];
		if (target !== undefined) {
			place(name, target, step < 0 ? "before" : "after");
		}
	};
	const moveChips = useListMotion();
	return (
		<div className="relative">
			<div
				ref={moveChips}
				className="flex min-h-8 flex-wrap items-center gap-1 rounded-lg border border-input px-1.5 py-1 max-sm:min-h-11 max-sm:bg-well focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30"
			>
				{shown.map((name, i) => (
					<React.Fragment key={name}>
						{i > 0 && <span className="px-0.5 text-muted-foreground text-xs">{join}</span>}
						<RuleTagChip
							name={name}
							field={chipField}
							order={shown}
							carried={carriedName === name}
							className={look.chip}
							onPlace={place}
							onNudge={(step) => nudge(name, step)}
						>
							<TagPath name={name} />
							{hasSubtags(tags.data ?? [], name) && (
								<SubtagsButton
									tag={name}
									reach={tagReachIn(row, name)}
									onChange={(reach) => onChange(setTagReach(row, name, reach))}
									className={CHIP_BUTTON}
								/>
							)}
							<button
								type="button"
								onClick={() => remove(name)}
								aria-label={`Remove ${name}`}
								className={cn(
									"rounded p-0.5 opacity-60 hover:bg-foreground/10 hover:opacity-100",
									CHIP_BUTTON,
								)}
							>
								<X className="size-3" />
							</button>
						</RuleTagChip>
					</React.Fragment>
				))}
				<input
					role="combobox"
					aria-expanded={open}
					aria-controls={listId}
					aria-autocomplete="list"
					aria-label="Tags"
					// biome-ignore lint/a11y/noAutofocus: a rule just added, to pick its tags
					autoFocus={autoFocus}
					value={text}
					placeholder={row.tags.length === 0 ? "Search your tags" : "Add a tag"}
					onChange={(e) => {
						setText(e.target.value);
						setActive(0);
						setOpen(true);
					}}
					onFocus={() => setOpen(true)}
					onBlur={() => setOpen(false)}
					onKeyDown={onKeyDown}
					className="h-6 min-w-24 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground max-sm:h-9"
				/>
			</div>
			{open && (
				<div
					id={listId}
					role="listbox"
					className="card-surface absolute inset-x-0 top-full z-20 mt-1 p-1"
				>
					{matches.map((t, i) => (
						<div
							key={t.id}
							role="option"
							tabIndex={-1}
							aria-selected={i === active}
							// Keeps focus in the input so the list stays open for the next pick.
							onMouseDown={(e) => {
								e.preventDefault();
								add(t.name);
							}}
							onMouseEnter={() => setActive(i)}
							className={cn(
								"flex cursor-pointer items-center gap-3 rounded-md px-2 py-1 text-sm max-sm:min-h-11",
								i === active && "bg-muted",
							)}
						>
							<TagPath name={t.name} />
							<span className="ml-auto shrink-0 text-muted-foreground text-xs tabular-nums">
								{t.trackCount.toLocaleString()}
							</span>
						</div>
					))}
					{matches.length === 0 && (
						<p className="px-2 py-1 text-muted-foreground text-sm">
							{needle === "" ? "Every tag is already here." : `No tag contains “${text.trim()}”.`}
						</p>
					)}
				</div>
			)}
		</div>
	);
}

/** What a names row's field asks for while it is empty, and whether it holds keys. */
const NAME_INPUT: Record<NamesField, { placeholder: string; keys: boolean }> = {
	artist: { placeholder: "Add an artist", keys: false },
	album: { placeholder: "Add an album", keys: false },
	genre: { placeholder: "Add a genre", keys: false },
	key: { placeholder: "Add a key", keys: true },
};

/** A names row's names, suggested from the library's own values; keys in the user's notation. */
function NamesPicker({
	row,
	onChange,
	wording,
}: {
	row: NamesRow;
	onChange: (row: NamesRow) => void;
	wording: Wording;
}) {
	const id = useId();
	const tracks = useTracks();
	const { placeholder, keys } = NAME_INPUT[row.field];
	const shown = (name: string) => (keys ? wording.key(name) : name);
	const options = useMemo((): ComboOption[] => {
		const counts = new Map<string, number>();
		for (const track of tracks.data ?? []) {
			for (const name of NAMES_OF[row.field](track)) {
				const label = keys ? wording.key(name) : name;
				counts.set(label, (counts.get(label) ?? 0) + 1);
			}
		}
		return [...counts].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count }));
	}, [tracks.data, row.field, keys, wording]);
	return (
		<TagCombobox
			id={id}
			value={joinNames(row.names.map(shown))}
			options={options}
			multi
			placeholder={placeholder}
			touched={false}
			onChange={(value) =>
				onChange({
					...row,
					names: splitNames(value).map((n) => (keys ? (normalizeKey(n) ?? n) : n)),
				})
			}
		/>
	);
}

/** A number box that lets the field be empty while typing; `onCommit` gets null when empty. */
export function NumberBox({
	value,
	onCommit,
	label,
	placeholder,
	min = 0,
}: {
	value: number | null;
	onCommit: (n: number | null) => void;
	label: string;
	placeholder?: string;
	min?: number;
}) {
	const [text, setText] = useState(value === null ? "" : String(value));
	useEffect(() => {
		setText((t) => (Number(t) === value || (t === "" && value === null) ? t : String(value ?? "")));
	}, [value]);
	return (
		<Input
			type="number"
			inputMode="decimal"
			min={min}
			aria-label={label}
			placeholder={placeholder}
			className="w-16 text-center tabular-nums max-sm:h-11 max-sm:w-20 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
			value={text}
			onChange={(e) => {
				setText(e.target.value);
				const n = e.target.value.trim() === "" ? null : Number(e.target.value);
				if (n === null || (Number.isFinite(n) && n >= min)) {
					onCommit(n);
				}
			}}
		/>
	);
}

function RangeControl({ row, onChange }: { row: RangeRow; onChange: (row: RangeRow) => void }) {
	const label = FIELDS[row.field].label;
	return (
		<div className="flex items-center gap-2">
			<NumberBox
				label={`Lowest ${label}`}
				placeholder="Any"
				value={row.min}
				onCommit={(min) => onChange({ ...row, min })}
			/>
			<span className="text-muted-foreground text-sm">to</span>
			<NumberBox
				label={`Highest ${label}`}
				placeholder="Any"
				value={row.max}
				onCommit={(max) => onChange({ ...row, max })}
			/>
		</div>
	);
}

const UNIT_OPTIONS: PickerOption<"days" | "weeks" | "months">[] = [
	{ value: "days", label: "days", icon: Calendar1 },
	{ value: "weeks", label: "weeks", icon: CalendarRange },
	{ value: "months", label: "months", icon: CalendarDays },
];

/** How long ago, or which day: the test before it says which. */
function AddedControl({ row, onChange }: { row: AddedRow; onChange: (row: AddedRow) => void }) {
	const setWhen = (next: AddedRule) => onChange({ ...row, when: next });
	const { when } = row;
	return (
		<div className="flex flex-wrap items-center gap-2">
			{when.kind === "within" ? (
				<>
					<NumberBox
						label="How many"
						min={1}
						value={when.amount}
						onCommit={(n) => n !== null && setWhen({ ...when, amount: Math.round(n) })}
					/>
					<Picker
						label="Days, weeks or months"
						value={when.unit}
						options={UNIT_OPTIONS}
						onChange={(unit) => setWhen({ ...when, unit })}
					/>
				</>
			) : (
				<DateField
					label="Date"
					clearable={false}
					value={dateInput(when.date)}
					onChange={(text) => {
						const date = fromDateInput(text);
						if (date !== null) {
							setWhen({ ...when, date });
						}
					}}
				/>
			)}
			<span
				className="rounded border px-1.5 py-px text-muted-foreground text-xs max-sm:hidden"
				data-hint={DEVICE_ONLY_NOTE}
			>
				This device only
			</span>
			<p className="basis-full text-muted-foreground text-xs sm:hidden">{DEVICE_ONLY_NOTE}</p>
		</div>
	);
}

/** The control for a row's value; nothing for a test that needs none. */
function ValueControl({
	row,
	onChange,
	wording,
	autoFocus,
}: {
	row: RuleRow;
	onChange: (row: RuleRow) => void;
	wording: Wording;
	autoFocus: boolean;
}): ReactNode {
	switch (row.kind) {
		case "tags":
			return <TagPicker row={row} onChange={onChange} autoFocus={autoFocus} />;
		case "names":
			return <NamesPicker row={row} onChange={onChange} wording={wording} />;
		case "range":
			return <RangeControl row={row} onChange={onChange} />;
		case "added":
			return <AddedControl row={row} onChange={onChange} />;
		case "empty":
			return null;
	}
}

// ---- rows --------------------------------------------------------------------------

/**
 * A key per row object that stays with the row while it is edited, moved and removed here, so
 * its controls keep their focus and the rows after a removed one slide up.
 */
const rowKeys = new WeakMap<object, string>();
let lastKey = 0;

export function rowKey(row: object): string {
	const known = rowKeys.get(row);
	if (known !== undefined) {
		return known;
	}
	lastKey += 1;
	const key = `row-${lastKey}`;
	rowKeys.set(row, key);
	return key;
}

const FIELD_OPTIONS = Object.values(FIELDS).map((f) => ({ value: f.id, label: f.label }));

/** A row being moved by its handle in the builder `list`, if any. */
const movedRow = (payload: DragPayload | null, list: string) =>
	payload?.type === "ruleRow" && payload.list === list ? payload.key : null;

/** Rows say nothing as they are dragged over each other: the list shows them in their new order. */
const QUIET_MOVE = { accepts: true, verb: "" } as const;

function RowLine({
	row,
	rowId,
	list,
	order,
	carried,
	wording,
	autoFocus,
	onChange,
	onRemove,
	onPlace,
	onNudge,
}: {
	row: FilterRow;
	/** Its key in the builder, for moving it. */
	rowId: string;
	/** The builder the row is in; it moves only among that builder's rows. */
	list: string;
	/** The rows' keys as drawn now, a dragged one already in its new place. */
	order: readonly string[];
	/** Picked up and being moved: it stays dim where it would land. */
	carried: boolean;
	wording: Wording;
	autoFocus: boolean;
	onChange: (row: RuleRow) => void;
	onRemove: () => void;
	onPlace: (moved: string, target: string, side: Side) => void;
	onNudge: (step: -1 | 1) => void;
}) {
	const touch = useTouch();
	const line = useRef<HTMLLIElement | null>(null);
	const handle = useRef<HTMLButtonElement>(null);
	/** Set as the row is moved from the keyboard: it is put back in the page, losing focus. */
	const keepFocus = useRef(false);
	const at = order.indexOf(rowId);
	useLayoutEffect(() => {
		if (keepFocus.current && at >= 0) {
			keepFocus.current = false;
			handle.current?.focus();
		}
	}, [at]);
	const zoneRef = useDropZone({
		aim: (payload, down) => {
			const moved = movedRow(payload, list);
			if (moved === null) {
				return null;
			}
			const side: Side = down < 0.5 ? "before" : "after";
			if (moved === rowId || !movesToward(order, moved, rowId, side)) {
				return "hold";
			}
			return { side, mark: "none", verdict: QUIET_MOVE, place: { list, target: rowId, side } };
		},
		drop: (payload, side) => {
			const moved = movedRow(payload, list);
			if (moved !== null && side !== "into") {
				onPlace(moved, rowId, side);
			}
			return "origin";
		},
	});
	const place = isRuleRow(row) ? placeOf(row) : null;
	const Icon = rowIcon(row);
	return (
		<li
			ref={(element) => {
				line.current = element;
				zoneRef(element);
			}}
			data-carried={carried}
			className="flex flex-wrap items-start gap-2 transition-opacity"
		>
			<button
				ref={handle}
				type="button"
				aria-label="Move this rule"
				data-hint={touch ? undefined : "Drag, or press Alt and ↑ or ↓, to move it"}
				onPointerDown={(e) => {
					if (line.current) {
						startDrag(e, {
							origin: line.current,
							face: line.current,
							byTouch: true,
							payload: () => ({ type: "ruleRow", list, key: rowId }),
						});
					}
				}}
				onKeyDown={(e) => {
					if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
						e.preventDefault();
						keepFocus.current = true;
						onNudge(e.key === "ArrowUp" ? -1 : 1);
					}
				}}
				className="grid h-8 w-5 shrink-0 cursor-grab touch-none place-items-center rounded text-muted-foreground/60 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 max-sm:h-11 max-sm:w-8"
			>
				<GripVertical className="size-3.5" />
			</button>
			{place && isRuleRow(row) ? (
				<>
					<Select
						label="Field"
						value={place.field}
						options={FIELD_OPTIONS}
						onChange={(id) => {
							const field = Object.values(FIELDS).find((f) => f.id === id);
							if (field) {
								onChange(withField(row, field.id));
							}
						}}
						className="w-28 max-sm:w-auto max-sm:flex-1"
					/>
					<Select
						label="Test"
						value={place.test}
						options={FIELDS[place.field].tests.map((t) => ({ value: t.id, label: t.label }))}
						onChange={(id) => {
							const test = FIELDS[place.field].tests.find((t) => t.id === id);
							if (test) {
								onChange(withTest(row, test.id));
							}
						}}
						className="w-32 max-sm:w-auto max-sm:flex-1"
					/>
					<div className="min-w-0 flex-1 max-sm:order-last max-sm:basis-full max-sm:pl-10 empty:hidden">
						<ValueControl row={row} onChange={onChange} wording={wording} autoFocus={autoFocus} />
					</div>
				</>
			) : (
				<span className="flex h-8 min-w-0 flex-1 items-center gap-1.5 text-sm max-sm:h-11">
					<Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
					<span className="truncate">
						<RowWords row={row} wording={wording} />
					</span>
				</span>
			)}
			<Button
				variant="ghost"
				size="icon-sm"
				aria-label="Remove this rule"
				onClick={onRemove}
				className="mt-0.5 ml-auto text-muted-foreground max-sm:mt-0 max-sm:size-11"
			>
				<X />
			</Button>
		</li>
	);
}

const MATCH_OPTIONS: { value: Match; label: string }[] = [
	{ value: "all", label: "all" },
	{ value: "any", label: "any" },
];

/**
 * Rows of field, test and value, joined by "all" or "any": the one editor of search filters and
 * of a smart playlist's rules. The order of the rows is the user's, and names a smart playlist.
 * Rows only a search has show in words, to move or remove.
 */
export function FilterBuilder({
	rules,
	onChange,
	className,
}: {
	rules: { match: Match; rows: readonly FilterRow[] };
	onChange: (next: { match: Match; rows: FilterRow[] }) => void;
	className?: string;
}) {
	const list = useId();
	const wording = useWording();
	const moveRows = useListMotion();
	/** The row "+ Rule" just added, whose tags are picked next. */
	const [added, setAdded] = useState<object | null>(null);
	const rows = rules.rows;
	const keys = rows.map(rowKey);
	const set = (next: FilterRow[]) => onChange({ match: rules.match, rows: next });

	const moving = movedRow(useDragPayload(), list);
	const carried = movedRow(useCarried(), list);
	const aim = useDropAim();
	const items = rows.map((row, i) => ({ row, key: keys[i] ?? "" }));
	const shown = previewOrder(items, (item) => item.key, list, moving, aim?.place);
	const order = shown.map((item) => item.key);

	const replace = (at: number, next: RuleRow) => {
		const was = rows[at];
		if (was !== undefined) {
			rowKeys.set(next, rowKey(was));
		}
		set(rows.map((row, i) => (i === at ? next : row)));
	};
	const reorder = (keyed: readonly string[]) => {
		const byKey = new Map(items.map((item) => [item.key, item.row]));
		set(keyed.flatMap((key) => byKey.get(key) ?? []));
	};
	const nudge = (at: number, step: -1 | 1) => {
		const to = at + step;
		const moved = keys[at];
		const target = keys[to];
		if (moved !== undefined && target !== undefined) {
			reorder(placeKey(keys, moved, target, step < 0 ? "before" : "after"));
		}
	};
	const addRow = () => {
		const row: RuleRow = { ...NEW_ROW };
		setAdded(row);
		set([...rows, row]);
	};

	return (
		<div {...LIST_GROUP} className={cn("space-y-2", className)}>
			{rows.length > 1 && (
				<div className="flex items-center gap-2 text-sm">
					<span>Songs matching</span>
					<Select
						label="All or any of the rules"
						value={rules.match}
						options={MATCH_OPTIONS}
						onChange={(match) =>
							onChange({ match: match === "any" ? "any" : "all", rows: [...rows] })
						}
						className="w-20"
					/>
					<span>of these rules</span>
				</div>
			)}
			<ol ref={moveRows} className="space-y-2">
				{shown.map(({ row, key }) => {
					const at = keys.indexOf(key);
					return (
						<RowLine
							key={key}
							row={row}
							rowId={key}
							list={list}
							order={order}
							carried={carried === key}
							wording={wording}
							autoFocus={row === added}
							onChange={(next) => replace(at, next)}
							onRemove={() => set(rows.filter((_, i) => i !== at))}
							onPlace={(moved, target, side) => reorder(placeKey(keys, moved, target, side))}
							onNudge={(step) => nudge(at, step)}
						/>
					);
				})}
			</ol>
			<Button variant="ghost" size="sm" onClick={addRow} className="text-muted-foreground">
				<Plus /> Rule
			</Button>
		</div>
	);
}

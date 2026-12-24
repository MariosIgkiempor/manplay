import { useQuery } from "@tanstack/react-query";
import { ListFilter, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useId, useMemo, useRef, useState } from "react";
import {
	FilterBuilder,
	RowWords,
	rowIcon,
	rowKey,
	useWording,
} from "#/components/filter-builder.tsx";
import { FormFooter } from "#/components/form-frame.tsx";
import { BAR_INPUT, goToStart, ListBar } from "#/components/list-bar.tsx";
import { SubtagsButton } from "#/components/subtags-toggle.tsx";
import { TagMark, TagWords } from "#/components/tag-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { listPlaylists, type Tag } from "#/lib/api.ts";
import { plural } from "#/lib/export-selection.ts";
import { NEW_ROW } from "#/lib/filter-rules.ts";
import { focusListRow } from "#/lib/keys.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { useTracks } from "#/lib/queries.ts";
import {
	addPick,
	NO_SEARCH,
	type OnDeviceIds,
	pickKey,
	type SearchRow,
	type SearchRules,
	type Suggestion,
	type SuggestionGroup,
	searchRowAsks,
	storableRules,
	suggest,
} from "#/lib/search.ts";
import { hasRules, setTagReach, tagReachIn, type Wording } from "#/lib/smart-rules.ts";
import { hasSubtags } from "#/lib/tag-tree.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { useLibraryTags } from "#/lib/use-library-tags.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { useSaveAsSmartPlaylist } from "#/lib/use-smart.ts";
import { cn } from "#/lib/utils.ts";

/**
 * A row of the search in the bar, in words. A tag row of one tag that has subtags has a button to
 * leave their songs out.
 */
function RowChip({
	row,
	wording,
	tags,
	onChange,
	onRemove,
}: {
	row: SearchRow;
	wording: Wording;
	tags: readonly Tag[];
	onChange: (row: SearchRow) => void;
	onRemove: () => void;
}) {
	const Icon = rowIcon(row);
	const tagsRow = row.kind === "tags" ? row : null;
	const lone = tagsRow?.tags.length === 1 ? tagsRow.tags[0] : undefined;
	return (
		<span
			className={cn(
				"flex max-w-60 shrink-0 items-center gap-1 rounded-md bg-primary/15 py-0.5 pr-0.5 pl-1.5 text-primary-ink text-xs max-sm:h-7 max-sm:max-w-[calc(100%-0.25rem)] max-sm:rounded-full max-sm:py-0 max-sm:pr-0 max-sm:pl-2.5",
				tagsRow?.match === "none" && "bg-destructive/15 text-destructive",
			)}
		>
			<Icon className="size-3 shrink-0" aria-hidden="true" />
			<span className="min-w-0 truncate">
				<RowWords row={row} wording={wording} />
			</span>
			{tagsRow && lone !== undefined && hasSubtags(tags, lone) && (
				<SubtagsButton
					tag={lone}
					reach={tagReachIn(tagsRow, lone)}
					onChange={(reach) => onChange(setTagReach(tagsRow, lone, reach))}
					className="hover:bg-primary/20 max-sm:-mx-1 max-sm:px-4"
				/>
			)}
			<button
				type="button"
				aria-label="Remove this filter"
				className="touch-target rounded-md p-0.5 hover:bg-primary/20 max-sm:px-4"
				onMouseDown={(e) => e.preventDefault()}
				onClick={onRemove}
			>
				<X className="size-3" />
			</button>
		</span>
	);
}

/** Why the search cannot be saved as a smart playlist yet; null when it can. */
function unsavable(search: SearchRules): string | null {
	const rules = storableRules(search);
	if (rules === null) {
		return "Cannot save a song, a playlist or On this device";
	}
	return hasRules(rules) ? null : "Add a rule first";
}

/** The search's rules to change, and a smart playlist to make of them. */
function FilterCard({
	search,
	onSearch,
	found,
}: {
	search: SearchRules;
	onSearch: (next: SearchRules) => void;
	found: number;
}) {
	const save = useSaveAsSmartPlaylist();
	const rules = storableRules(search);
	const why = unsavable(search);
	return (
		<>
			<FilterBuilder rules={search} onChange={onSearch} />
			<FormFooter status={plural(found, "song")}>
				<span data-hint={why ?? undefined}>
					<Button
						disabled={why !== null || save.isPending}
						onClick={() => rules && save.mutate(rules)}
					>
						Save as smart playlist
					</Button>
				</span>
			</FormFooter>
		</>
	);
}

/**
 * Whether the Filter card is open. Opened on no rules, it has one to fill in; the rules left empty
 * go once it has closed (`closed`), so it leaves at the size it had.
 */
function useFilterOpen(search: SearchRules, onSearch: (next: SearchRules) => void) {
	const [open, setOpen] = useState(false);
	// Read as each happens, not as last drawn: it can be pressed again as it goes.
	const wanted = useRef(false);
	const latest = useRef(search);
	latest.current = search;
	const setRows = (rows: SearchRules["rows"]) => {
		latest.current = { ...latest.current, rows };
		onSearch(latest.current);
	};
	const toggle = (next: boolean) => {
		wanted.current = next;
		setOpen(next);
		if (next && latest.current.rows.length === 0) {
			setRows([{ ...NEW_ROW }]);
		}
	};
	const closed = () => {
		const asked = latest.current.rows.filter(searchRowAsks);
		if (!wanted.current && asked.length !== latest.current.rows.length) {
			setRows(asked);
		}
	};
	return { open, toggle, closed };
}

interface Props {
	search: SearchRules;
	onSearch: (search: SearchRules) => void;
	text: string;
	onText: (text: string) => void;
	/** Called before Enter moves on to the songs found, which have to be drawn by then. */
	onGoToSongs: () => void;
	/** How many songs the rows pick, before the typed text. */
	found: number;
	/** The songs "On this device" finds; null leaves it out. */
	onDevice: OnDeviceIds;
	/** After Filter, at the bar's end: how the results are sorted. */
	children?: ReactNode;
}

/**
 * The library's bar, whose search is a command palette: type to filter, or pick artists, songs,
 * playlists and tags, each joining a row of the search's rules. The rules are chips in the field,
 * and Filter opens them to change.
 */
export function SearchPalette({
	search,
	onSearch,
	text,
	onText,
	onGoToSongs,
	found,
	onDevice,
	children,
}: Props) {
	const tracks = useTracks();
	const playlists = useQuery({ queryKey: ["playlists"], queryFn: listPlaylists });
	const tags = useLibraryTags();
	const wording = useWording();
	const listId = useId();
	const input = useRef<HTMLInputElement>(null);
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);
	const phone = usePhoneLayout();
	const moveChips = useListMotion();
	const filter = useFilterOpen(search, onSearch);

	const groups = useMemo(
		() =>
			// On a phone typing filters the page itself, with nothing over it to pick from.
			phone
				? []
				: suggest(text, tracks.data ?? [], playlists.data ?? [], tags.data ?? [], search, onDevice),
		[phone, text, tracks.data, playlists.data, tags.data, search, onDevice],
	);
	const flat: Suggestion[] = groups.flatMap((g) => g.items);
	const rows = search.rows;
	const setRows = (next: readonly SearchRow[]) => onSearch({ ...search, rows: next });

	const pick = (s: Suggestion) => {
		onSearch(addPick(search, s.pick));
		onText("");
		setActive(0);
	};
	const clear = () => {
		onSearch(NO_SEARCH);
		onText("");
	};

	const move = (step: number) =>
		setActive((i) => (flat.length === 0 ? 0 : (i + step + flat.length) % flat.length));

	// Handlers return true when they consumed the key (so its default action is suppressed).
	const goDown = () => {
		setOpen(true);
		move(1);
		return true;
	};
	const goUp = () => {
		setOpen(true);
		move(-1);
		return true;
	};
	// With no suggestion showing, Enter goes on to the songs found, to move through with J and K.
	const choose = () => {
		const s = open ? flat[active] : undefined;
		if (s) {
			pick(s);
		} else if (phone) {
			input.current?.blur();
		} else {
			onGoToSongs();
			focusListRow();
		}
		return true;
	};
	// Escape closes the suggestions, then empties the text, then leaves the field.
	const onEscape = () => {
		if (open && groups.length > 0) {
			setOpen(false);
		} else if (text !== "") {
			onText("");
		} else {
			input.current?.blur();
		}
		return true;
	};
	const backspace = () => {
		const last = rows.findLast(searchRowAsks);
		if (text === "" && last !== undefined) {
			setRows(rows.filter((r) => r !== last));
		}
		return false;
	};
	const keys = new Map<string, () => boolean>([
		["ArrowDown", goDown],
		["ArrowUp", goUp],
		["Enter", choose],
		["Escape", onEscape],
		["Backspace", backspace],
	]);

	const onKeyDown = (e: KeyboardEvent) => {
		if (keys.get(e.key)?.()) {
			e.preventDefault();
		}
	};

	const chips = rows.filter(searchRowAsks);
	const lit = chips.length > 0;
	const placeholder = lit
		? ""
		: phone
			? "Search your library"
			: "Search songs, artists, playlists, tags…";
	return (
		<ListBar>
			<ListBar.Field
				active={text !== "" || lit}
				onClear={text !== "" || lit ? clear : undefined}
				tour="page-search"
			>
				<div
					ref={moveChips}
					className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto no-scrollbar"
				>
					{chips.map((row) => (
						<RowChip
							key={rowKey(row)}
							row={row}
							wording={wording}
							tags={tags.data ?? []}
							onChange={(next) => setRows(rows.map((r) => (r === row ? next : r)))}
							onRemove={() => setRows(rows.filter((r) => r !== row))}
						/>
					))}
					<input
						ref={input}
						data-page-search
						value={text}
						onChange={(e) => {
							onText(e.target.value);
							setActive(0);
							setOpen(true);
							goToStart(e.currentTarget);
						}}
						onFocus={() => setOpen(true)}
						onBlur={() => setOpen(false)}
						onKeyDown={onKeyDown}
						placeholder={placeholder}
						enterKeyHint="search"
						aria-label="Search"
						role="combobox"
						aria-expanded={open && groups.length > 0}
						aria-controls={listId}
						className={cn(BAR_INPUT, lit && "min-w-24 max-sm:min-w-12")}
					/>
				</div>
				{open && groups.length > 0 && (
					<SuggestionList
						id={listId}
						groups={groups}
						active={active}
						onActive={setActive}
						onPick={pick}
					/>
				)}
			</ListBar.Field>
			<ListBar.Filter open={filter.open} onOpen={filter.toggle} onClosed={filter.closed} lit={lit}>
				<FilterCard search={search} onSearch={onSearch} found={found} />
			</ListBar.Filter>
			{children}
		</ListBar>
	);
}

/** The icon a palette entry shows: the one of the chip it adds to. */
function pickIcon(s: Suggestion) {
	const added = addPick(NO_SEARCH, s.pick).rows[0];
	return added === undefined ? ListFilter : rowIcon(added);
}

function SuggestionList({
	id,
	groups,
	active,
	onActive,
	onPick,
}: {
	id: string;
	groups: SuggestionGroup[];
	active: number;
	onActive: (i: number) => void;
	onPick: (s: Suggestion) => void;
}) {
	// Suggestions that stay slide to their new places as typing narrows them; new ones show at once.
	const moveSuggestions = useListMotion({ movesOnly: true });
	let index = -1;
	return (
		<div
			ref={moveSuggestions}
			id={id}
			role="listbox"
			className="card-surface absolute top-full -left-2 z-30 mt-1 max-h-80 w-[calc(100%+1rem)] max-w-xl origin-top motion-pop animate-in overflow-y-auto p-1 fade-in-0 zoom-in-[0.92] motion-reduce:animate-none text-sm"
		>
			{groups.map((g) => (
				<div key={g.title} {...LIST_GROUP}>
					<div className="px-2 pt-1.5 pb-0.5 font-medium text-muted-foreground text-xs uppercase tracking-wide">
						{g.title}
					</div>
					{g.items.map((s) => {
						index += 1;
						const i = index;
						const Icon = pickIcon(s);
						return (
							// biome-ignore lint/a11y/useKeyWithClickEvents: keyboard handled by the input
							<div
								key={pickKey(s.pick)}
								role="option"
								tabIndex={-1}
								aria-selected={i === active}
								className={cn(
									"flex cursor-default items-center gap-2 rounded-md px-2 py-1.5",
									i === active && "bg-muted",
								)}
								onMouseEnter={() => onActive(i)}
								onMouseDown={(e) => e.preventDefault()}
								onClick={() => onPick(s)}
								{...(s.pick.kind === "untagged" ? tourTarget("search-untagged") : {})}
							>
								{s.pick.kind === "tag" ? (
									<>
										<TagMark name={s.pick.name} className="text-muted-foreground" />
										<TagWords name={s.pick.name} section="search" className="flex-1" />
									</>
								) : (
									<>
										<Icon className="size-4 shrink-0 text-muted-foreground" />
										<span className="flex-1 truncate">{s.label}</span>
									</>
								)}
								<span className="truncate text-muted-foreground text-xs">{s.hint}</span>
							</div>
						);
					})}
				</div>
			))}
		</div>
	);
}

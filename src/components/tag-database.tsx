import { type UseQueryResult, useQueries } from "@tanstack/react-query";
import {
	AudioLines,
	Building2,
	Disc3,
	Hash,
	Languages,
	Layers,
	ListMusic,
	Merge,
	Mic2,
	Pencil,
	PenLine,
	Play,
	Plus,
	Shuffle,
	Smile,
	Tags,
	Trash2,
	X,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { ChooseLibraryFolder } from "#/components/choose-library-folder.tsx";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import { InlineInput } from "#/components/inline-edit.tsx";
import { LoadMore } from "#/components/load-more.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { RowMenu } from "#/components/menu.tsx";
import { MoreButton } from "#/components/more-button.tsx";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { Cover, PageHeader } from "#/components/page-header.tsx";
import { Screen } from "#/components/screen.tsx";
import { SortMenu } from "#/components/sort-menu.tsx";
import { Stat, StatusBar } from "#/components/status-bar.tsx";
import { TagCombobox } from "#/components/tag-combobox.tsx";
import { TagField } from "#/components/tag-field.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { SearchField } from "#/components/ui/search-field.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { usePlayer } from "#/context/player-context.ts";
import { useActionState } from "#/lib/action-state.ts";
import { albumKey } from "#/lib/albums.ts";
import { type FixReport, type Track, tagValues } from "#/lib/api.ts";
import { foldText } from "#/lib/compare-text.ts";
import { flyInto, liftCopies, popLanded, riseFrom } from "#/lib/drop-motion.ts";
import { duration } from "#/lib/format.ts";
import { LIST_EDGE } from "#/lib/list-edge-motion.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SIDES, ROW_CHOSEN, ROW_HOVER, ROW_RULE, ROWS } from "#/lib/page-layout.ts";
import { askName, nonBlankName } from "#/lib/phone-name.ts";
import { useTagDatabaseOps, useTracks } from "#/lib/queries.ts";
import { useScreenState } from "#/lib/screen-memory.ts";
import { type ListSort, VALUE_SORTS, type ValueSort } from "#/lib/sorting.ts";
import {
	songsByValue,
	songsWithValue,
	VALUE_FIELDS,
	type ValueField,
	valueField,
} from "#/lib/track-fields.ts";
import { useLibraryTags } from "#/lib/use-library-tags.ts";
import { usePhoneLayout, useTouch } from "#/lib/use-phone-layout.ts";
import { useProgressive } from "#/lib/use-progressive.ts";
import { cn } from "#/lib/utils.ts";
import { FIGURE } from "#/lib/vinyl.ts";

interface Item {
	value: string;
	count: number;
}

/** A change waiting for the user's go-ahead. `to` of `null` deletes. */
/** Marks a value's row with its value, for finding it again after the list is read anew. */
const VALUE_ATTRIBUTE = "data-value";

/** The row on screen showing `value`, if it is drawn. */
function rowOf(value: string): HTMLElement | null {
	for (const row of document.querySelectorAll<HTMLElement>(`[${VALUE_ATTRIBUTE}]`)) {
		if (same(row.getAttribute(VALUE_ATTRIBUTE) ?? "", value)) {
			return row;
		}
	}
	return null;
}

/**
 * Keys that keep a value's row the same row when it is renamed or merged, so it slides to its
 * new place in the list instead of one row going and another appearing. The other values of a
 * merge fly into the row they joined, which springs as they land and shows how many songs it
 * gained.
 */
function useRowKeys() {
	const keys = useRef(new Map<string, string>());
	const keyOf = (value: string) => keys.current.get(value.toLowerCase()) ?? value;
	return {
		keyOf,
		/**
		 * Called once `from` are moved into `to`, before the list is read again: the row that stays
		 * keeps its key under the new name, and the others lift off to fly into it. Returns what
		 * lands them once the list shows the change.
		 */
		beforeMerge: (from: readonly string[], to: string, items: readonly Item[]) => {
			const target = items.find((i) => same(i.value, to));
			const stays = target?.value ?? from[0] ?? to;
			keys.current.set(to.toLowerCase(), keyOf(stays));
			const away = from.filter((f) => !same(f, stays));
			const gained = items
				.filter((i) => away.some((f) => same(f, i.value)))
				.reduce((sum, i) => sum + i.count, 0);
			const lifted = liftCopies(away.flatMap((f) => rowOf(f) ?? []));
			return () => {
				const row = rowOf(to);
				flyInto(lifted, row, () => {
					if (row !== null) {
						popLanded(row);
						if (gained > 0) {
							riseFrom(row, `+${gained.toLocaleString()}`);
						}
					}
				});
			};
		},
	};
}

interface Pending {
	from: string[];
	to: string | null;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** A typed name for a new value; null when there is one already. */
const newName = (raw: string, existing: readonly Item[]): string | null =>
	existing.some((i) => same(i.value, raw)) ? null : raw.trim();
const byName = (a: Item, b: Item) => a.value.localeCompare(b.value);

/** One value's row, laid out like a song row, in the list's well. */
const ROW = `${PAGE_SIDES} group grid min-h-14 grid-cols-[1.25rem_2.5rem_minmax(0,1fr)_auto_auto] @max-md/main:grid-cols-[2.5rem_minmax(0,1fr)_auto_auto] items-center gap-3 py-1.5 text-sm`;

/** The field a row's name turns into, as tall as a finger needs. */
const NAME_FIELD = "pointer-coarse:h-11";

const NO_SONGS: readonly Track[] = [];

const FIELD_IDS = VALUE_FIELDS.map((f) => f.id);
const FILE_FIELDS = VALUE_FIELDS.filter((f) => f.id !== "library");

/** A field's values, and the read they come from, for its placeholder and its error. */
type Lists = Record<
	ValueField,
	{
		items: Item[];
		read: Pick<UseQueryResult<unknown>, "isPending" | "isError" | "error" | "data" | "refetch">;
	}
>;

/** Values of every field at once, so the field list can show how many each has. */
function useAllItems(): Lists {
	const files = useQueries({
		queries: FILE_FIELDS.map((f) => ({
			queryKey: ["tag-values", f.id],
			queryFn: () => tagValues(f.id),
			staleTime: 30_000,
		})),
		combine: (results) =>
			FILE_FIELDS.flatMap((f, i) => {
				const read = results[i];
				return read ? [{ id: f.id, items: [...(read.data ?? [])].sort(byName), read }] : [];
			}),
	});
	const tags = useLibraryTags();
	return useMemo(() => {
		const out = {} as Lists;
		out.library = {
			items: (tags.data ?? []).map((t) => ({ value: t.name, count: t.trackCount })),
			read: tags,
		};
		for (const f of files) {
			out[f.id] = { items: f.items, read: f.read };
		}
		return out;
	}, [files, tags]);
}

/** The values whose name holds `query` (already trimmed and folded); all of them for none. */
function matching(items: Item[], query: string): Item[] {
	return query === "" ? items : items.filter((i) => foldText(i.value).includes(query));
}

/**
 * While searching, the field to show: the one open if anything in it matches, otherwise the first
 * field that has a match, so a search finds values on every tab and not only the open one.
 */
function fieldWithMatches(all: Lists, open: ValueField, query: string): ValueField {
	if (query === "" || matching(all[open].items, query).length > 0) {
		return open;
	}
	return FIELD_IDS.find((id) => matching(all[id].items, query).length > 0) ?? open;
}

function sorted(items: Item[], sort: ListSort<ValueSort>): Item[] {
	const sign = sort.desc ? -1 : 1;
	return [...items].sort((a, b) =>
		sort.key === "songs" ? sign * (a.count - b.count) || byName(a, b) : sign * byName(a, b),
	);
}

/** Browse, create, rename, merge and delete the values used across the library. */
export function TagDatabase() {
	const detail = useDetail();
	const player = usePlayer();
	const phone = usePhoneLayout();
	const tracks = useTracks();
	const all = useAllItems();
	const [source, setSource] = useScreenState<ValueField>("source", "artist");
	const { items, read } = all[source];
	const ops = useTagDatabaseOps(source);
	const [search, setSearch] = useScreenState("search", "");
	const [sort, setSort] = useScreenState<ListSort<ValueSort>>("sort", {
		key: "name",
		desc: false,
	});
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [editing, setEditing] = useState<string | null>(null);
	const [pending, setPending] = useState<Pending | null>(null);
	const [creating, setCreating] = useState(false);
	const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
	const rowKeys = useRowKeys();
	const migration = useActionState(ops.migrate, {
		removes: (p: Pending) => p.to === null,
		onDone: async (report, p) => {
			const landing = p.to === null ? null : rowKeys.beforeMerge(p.from, p.to, items);
			followRename(p);
			setSelected(new Set());
			setEditing(null);
			setNotice(noticeFor(report));
			await ops.refresh();
			requestAnimationFrame(() => landing?.());
		},
		onFailed: (e) => {
			setNotice({ ok: false, text: String(e) });
			void ops.refresh();
		},
	});
	const busy = migration.pending || ops.create.isPending;
	const isLibrary = source === "library";
	const unit = isLibrary ? "songs tagged" : "songs";
	const field = valueField(source);
	const label = field?.label ?? "Values";
	// Each value's songs, found once for the whole list: a row shows their covers and length.
	const songsOf = useMemo(() => songsByValue(tracks.data ?? [], source), [tracks.data, source]);
	const songsWith = (value: string) => {
		const songs = songsWithValue(songsOf, value);
		return songs.length === 0 ? NO_SONGS : songs;
	};

	// A different list starts clean.
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the source changes
	useEffect(() => {
		setSelected(new Set());
		setEditing(null);
		setPending(null);
		setCreating(false);
		setNotice(null);
	}, [source]);

	// The search covers every field: jump to one with matches when the open one has none.
	const query = foldText(search.trim());
	useEffect(() => {
		setSource((open) => fieldWithMatches(all, open, query));
	}, [all, query, setSource]);

	const shown = useMemo(() => sorted(matching(items, query), sort), [items, query, sort]);
	// Rows are drawn a page at a time as the list scrolls; counts and search use every value.
	const page = useProgressive(shown, (i) => i.value);
	// Searching, sorting, adding, renaming and deleting values, and notices above them, slide the
	// rows into their new places.
	const moveRows = useListMotion();
	const countOf = (names: string[]) =>
		items.filter((i) => names.some((n) => same(n, i.value))).reduce((sum, i) => sum + i.count, 0);
	const openValue = detail.view?.kind === "value" ? detail.view : null;
	const maxCount = useMemo(() => Math.max(1, ...items.map((i) => i.count)), [items]);

	const toggle = (value: string) =>
		setSelected((s) => {
			const next = new Set(s);
			if (!next.delete(value)) {
				next.add(value);
			}
			return next;
		});

	const startCreating = () =>
		phone
			? askName({
					title: `New ${(field?.one ?? "value").toLowerCase()}`,
					parse: (raw) => newName(raw, items),
					refusal: "There is one with that name already",
					onName: async (name) => {
						await ops.create.mutateAsync(name);
						setNotice({ ok: true, text: `Created “${name}”.` });
					},
				})
			: setCreating(true);

	const create = async (name: string) => {
		setNotice(null);
		try {
			await ops.create.mutateAsync(name);
			setCreating(false);
			setNotice({ ok: true, text: `Created “${name}”.` });
		} catch (e) {
			setNotice({ ok: false, text: String(e) });
		}
	};

	// Keep the slide-over on the value it was showing, under its new name.
	const followRename = (p: Pending) => {
		if (openValue?.field !== source || !p.from.some((f) => same(f, openValue.value))) {
			return;
		}
		if (p.to === null) {
			detail.close();
		} else {
			detail.open({ kind: "value", field: source, value: p.to });
		}
	};

	const run = (p: Pending) => {
		setPending(null);
		setNotice(null);
		void migration.start(p);
	};

	const rename = (item: Item, to: string) => {
		setEditing(null);
		if (to !== item.value) {
			setPending({ from: [item.value], to });
		}
	};

	const unused = items.filter((i) => i.count === 0).length;
	return (
		<Screen
			// The fields, the search across all of them, and any selection stay at hand.
			header={
				<PageHeader
					title="Metadata"
					actions={
						<Button
							variant="outline"
							disabled={busy || creating}
							onClick={startCreating}
							// A phone's bar has room for the open search field or for this, beside Back.
							className="max-sm:peer-has-[search[data-open=true]]/search:hidden"
						>
							<Plus /> Create
						</Button>
					}
					tabs={<FieldTabs all={all} query={query} source={source} onPick={setSource} />}
					search={
						<ValueSearch
							search={search}
							onSearch={setSearch}
							found={read.data === undefined ? undefined : shown.length}
							sort={sort}
							onSort={setSort}
						/>
					}
					below={
						selected.size > 0 && (
							<MigrateBar
								selected={[...selected]}
								items={items}
								isLibrary={isLibrary}
								busy={busy}
								onClear={() => setSelected(new Set())}
								onMigrate={(to) => run({ from: [...selected], to })}
								describe={(to) =>
									describeChange(
										{ from: [...selected], to },
										countOf([...selected]),
										items,
										!isLibrary,
									)
								}
							/>
						)
					}
				/>
			}
		>
			<DatabaseStats
				label={label}
				total={items.length}
				shown={shown.length}
				search={search}
				selected={selected.size}
			/>
			<div ref={moveRows}>
				<Notices notice={notice} error={ops.create.error} />
				<Loaded
					queries={[read]}
					what={label.toLowerCase()}
					placeholder={<ListPlaceholder rows={6} />}
				>
					{() => (
						<>
							{unused > 0 && (
								<p className={cn(PAGE_SIDES, "py-2.5 text-muted-foreground text-xs")}>
									{plural(unused, "value is", "values are")} not used by any song.
								</p>
							)}
							{shown.length === 0 && !creating && (
								<NoValues
									label={label}
									isLibrary={isLibrary}
									search={items.length > 0 ? search : null}
								/>
							)}
						</>
					)}
				</Loaded>
				<div {...LIST_EDGE} className={cn("has-[>div:empty]:hidden")}>
					<div {...LIST_EDGE} className={cn(ROWS, "empty:hidden")}>
						{creating && (
							<NewValueRow
								existing={items}
								label={label}
								onCreate={create}
								onCancel={() => setCreating(false)}
							/>
						)}
						{page.shown.map((item) => (
							<RowMenu
								key={rowKeys.keyOf(item.value)}
								label={item.value}
								items={[
									{
										label: "Show songs",
										icon: <ListMusic />,
										onSelect: () =>
											detail.open({ kind: "value", field: source, value: item.value }),
									},
									{
										label: "Play",
										icon: <Play />,
										disabled: item.count === 0,
										onSelect: () => player.play(songsWith(item.value), 0),
									},
									"separator",
									{
										label: "Rename",
										icon: <Pencil />,
										disabled: busy,
										onSelect: () =>
											phone
												? askName({
														title: "Rename",
														initial: item.value,
														parse: nonBlankName,
														onName: (to) => rename(item, to),
													})
												: setEditing(item.value),
									},
									{
										label: "Delete…",
										icon: <Trash2 />,
										destructive: true,
										disabled: busy,
										onSelect: () => setPending({ from: [item.value], to: null }),
									},
								]}
							>
								<Row
									item={item}
									songs={songsWith(item.value)}
									onPlay={() => player.play(songsWith(item.value), 0)}
									unit={unit}
									checked={selected.has(item.value)}
									selecting={selected.size > 0}
									max={maxCount}
									open={openValue?.field === source && same(openValue.value, item.value)}
									editing={editing === item.value}
									busy={busy}
									onOpen={() => detail.open({ kind: "value", field: source, value: item.value })}
									onToggle={() => toggle(item.value)}
									onEdit={() => setEditing(item.value)}
									onCancel={() => setEditing(null)}
									onRename={(to) => rename(item, to)}
									onDelete={() => run({ from: [item.value], to: null })}
									deletion={describeChange(
										{ from: [item.value], to: null },
										item.count,
										items,
										!isLibrary,
									)}
								/>
							</RowMenu>
						))}
					</div>
				</div>
				<LoadMore more={page.more} onMore={page.loadMore} />
			</div>
			{pending && (
				<Confirm
					pending={pending}
					affected={countOf(pending.from)}
					items={items}
					rewritesFiles={!isLibrary}
					onCancel={() => setPending(null)}
					onConfirm={() => run(pending)}
				/>
			)}
		</Screen>
	);
}

function Notices({
	notice,
	error,
}: {
	notice: { ok: boolean; text: string } | null;
	error: unknown;
}) {
	return (
		<>
			{notice && (
				<p
					className={cn(
						PAGE_SIDES,
						"py-3 text-sm",
						notice.ok ? "text-muted-foreground" : "text-destructive",
					)}
				>
					{notice.text}
				</p>
			)}
			{error != null && <ErrorLine className={cn(PAGE_SIDES, "py-3")}>{String(error)}</ErrorLine>}
		</>
	);
}

function noticeFor(report: FixReport | null): { ok: boolean; text: string } {
	if (!report) {
		return { ok: true, text: "Done." };
	}
	const failed = report.failed.length;
	if (failed === 0) {
		return { ok: true, text: `Updated ${plural(report.fixed, "song", "songs")}.` };
	}
	return {
		ok: false,
		text: `${report.fixed} updated, ${failed} failed: ${report.failed[0]?.error ?? ""}`,
	};
}

/** One tab per field, each counting its values; while searching, the fields with matches. */
function FieldTabs({
	all,
	query,
	source,
	onPick,
}: {
	all: Lists;
	query: string;
	source: ValueField;
	onPick: (f: ValueField) => void;
}) {
	return (
		<Segmented
			ruled={false}
			value={source}
			onChange={onPick}
			label="Fields"
			// While searching, only the fields with matches, so every hit is in view.
			items={VALUE_FIELDS.map((f) => ({
				value: f.id,
				label: f.label,
				icon: FIELD_ICONS[f.id],
				count: matching(all[f.id].items, query).length,
			})).filter((t) => query === "" || t.count > 0 || t.value === source)}
		/>
	);
}

/** Same search bar as the library: the field, then the sort menu at its right end. */
function ValueSearch({
	search,
	onSearch,
	found,
	sort,
	onSort,
}: {
	search: string;
	onSearch: (text: string) => void;
	/** How many values of the open field match; none until they are read. */
	found: number | undefined;
	sort: ListSort<ValueSort>;
	onSort: (sort: ListSort<ValueSort>) => void;
}) {
	return (
		<SearchField
			value={search}
			onChange={onSearch}
			placeholder="Search every field"
			label="Search values"
			{...(found === undefined ? {} : { count: found })}
			className="peer/search"
			// On a narrow phone, short of Back.
			openWidth="min(16rem, calc(100vw - 8.5rem))"
			trailing={
				<SortMenu
					options={VALUE_SORTS}
					value={sort}
					onChange={onSort}
					className="h-full px-2.5 text-sm"
				/>
			}
		/>
	);
}

const FIELD_ICONS: Record<ValueField, ReactNode> = {
	artist: <Mic2 />,
	albumArtist: <Disc3 />,
	genre: <AudioLines />,
	label: <Building2 />,
	grouping: <Layers />,
	composer: <PenLine />,
	remixer: <Shuffle />,
	mood: <Smile />,
	language: <Languages />,
	library: <Tags />,
};

function NoValues({
	label,
	isLibrary,
	search,
}: {
	label: string;
	isLibrary: boolean;
	/** What was searched for, when the field has values and none matched. */
	search: string | null;
}) {
	const touch = useTouch();
	if (search !== null) {
		return <EmptyState kind="search" query={search} title="No match" />;
	}
	return (
		<EmptyState title={`No ${label.toLowerCase()} yet`} action={<ChooseLibraryFolder />}>
			{isLibrary &&
				(touch ? "Hold a song in the Library to tag it." : "Right-click a song to tag it.")}
		</EmptyState>
	);
}

/** Status bar figures for the tag database view. */
function DatabaseStats({
	label,
	total,
	shown,
	search,
	selected,
}: {
	label: string;
	total: number;
	shown: number;
	search: string;
	selected: number;
}) {
	return (
		<StatusBar>
			<Stat label={label} value={total} />
			{search.trim() !== "" && <Stat label="Matching" value={shown} />}
			{selected > 0 && <Stat label="Selected" value={selected} />}
		</StatusBar>
	);
}

/** A temporary row at the top of the list, named in place: Enter creates it, Escape drops it. */
function NewValueRow({
	existing,
	label,
	onCreate,
	onCancel,
}: {
	existing: Item[];
	label: string;
	onCreate: (name: string) => void;
	onCancel: () => void;
}) {
	return (
		<div className={`${ROW} bg-primary/5`}>
			{/* Over the tick and cover columns, so the name sits where every row's name does. */}
			<Plus
				className="col-span-2 size-3.5 @max-md/main:col-span-1 @max-md/main:justify-self-center text-primary"
				aria-hidden="true"
			/>
			<InlineInput
				className={NAME_FIELD}
				initial=""
				label={`New ${label.toLowerCase()} value`}
				parse={(raw) => newName(raw, existing)}
				onCommit={onCreate}
				onCancel={onCancel}
			/>
			<span className="w-36 @max-md/main:hidden text-right text-muted-foreground text-xs">New</span>
			<span className="w-14 @max-md/main:hidden" />
		</div>
	);
}

function MigrateBar({
	selected,
	items,
	isLibrary,
	busy,
	onClear,
	onMigrate,
	describe,
}: {
	selected: string[];
	items: Item[];
	/** The library's own tags, a tree, rather than names in the files. */
	isLibrary: boolean;
	busy: boolean;
	onClear: () => void;
	onMigrate: (to: string | null) => void;
	describe: (to: string | null) => ChangeDescription;
}) {
	const id = useId();
	const [target, setTarget] = useState("");
	const to = target.trim();
	const options = items.filter((i) => !selected.includes(i.value));
	const merging = describe(to);
	const deleting = describe(null);
	return (
		<div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-1.5 pl-2">
			<span className="font-medium text-sm tabular-nums">{selected.length} selected</span>
			<Button size="icon-xs" variant="ghost" aria-label="Clear selection" onClick={onClear}>
				<X />
			</Button>
			<div className="ml-auto flex flex-wrap items-center gap-2">
				<div className="w-64">
					{isLibrary ? (
						<TagField
							value={target}
							onValueChange={setTarget}
							queryOf={(value) => value}
							withTag={(name) => name}
							offers={(tag) => !selected.some((name) => same(name, tag.name))}
							makesNew
							placeholder="Merge into…"
							aria-label="Merge into"
						/>
					) : (
						<TagCombobox
							id={id}
							value={target}
							options={options}
							multi={false}
							placeholder="Merge into…"
							touched={false}
							onChange={setTarget}
							className="bg-background dark:bg-background"
						/>
					)}
				</div>
				<ConfirmButton
					confirmLabel={merging.button.label}
					consequence={merging.button.consequence}
					onConfirm={() => onMigrate(to)}
					disabled={busy || to === ""}
				>
					<Merge /> Merge
				</ConfirmButton>
				<ConfirmButton
					variant="ghost"
					className="text-destructive hover:bg-destructive/10 hover:text-destructive"
					destructive
					confirmLabel={deleting.button.label}
					consequence={deleting.button.consequence}
					onConfirm={() => onMigrate(null)}
					disabled={busy}
				>
					<Trash2 /> Delete
				</ConfirmButton>
			</div>
		</div>
	);
}

function rowTint(checked: boolean, open: boolean): string {
	// The same marks as a song row: a cue tint for chosen rows, a cue rule for the one open.
	if (checked) {
		return `${ROW_CHOSEN} ${ROW_RULE}`;
	}
	return open ? `bg-muted/50 ${ROW_RULE}` : ROW_HOVER;
}

/** What a value's songs come to, under its name: how many albums they span and how long they run. */
function reach(songs: readonly Track[]): string {
	const albums = new Set(songs.map((t) => albumKey(t.artist, t.album))).size;
	const seconds = songs.reduce((sum, t) => sum + (t.durationMs ?? 0), 0) / 1000;
	return `${plural(albums, "album", "albums")} · ${duration(seconds)}`;
}

/** A value's mark: the covers of its songs, and the button that plays them. */
function ValueCover({
	name,
	songs,
	onPlay,
}: {
	name: string;
	songs: readonly Track[];
	onPlay: () => void;
}) {
	const playable = songs.length > 0;
	return (
		<button
			type="button"
			onClick={onPlay}
			disabled={!playable}
			aria-label={`Play ${name}`}
			className="group/cover touch-target relative size-10 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50"
		>
			<Cover
				tracks={songs}
				fallback={<Hash className="size-4" />}
				className="size-10 rounded-md shadow-none"
			/>
			{playable && (
				<span className="absolute inset-0 grid place-items-center rounded-md bg-black/50 text-white opacity-0 transition-opacity group-hover/cover:opacity-100 group-focus-visible/cover:opacity-100 pointer-coarse:opacity-100 [&_svg]:size-4">
					<Play />
				</span>
			)}
		</button>
	);
}

/** How many songs use a value; a phone names them, as it has no hint to say so. */
function UseCount({ count }: { count: number }) {
	return count === 0 ? (
		<span className="min-w-9 text-right italic">Unused</span>
	) : (
		<span className={cn("min-w-9 text-right", FIGURE)}>
			{count}
			<span className="font-sans sm:hidden"> {count === 1 ? "song" : "songs"}</span>
		</span>
	);
}

function Row({
	item,
	songs,
	onPlay,
	unit,
	checked,
	selecting,
	max,
	open,
	editing,
	busy,
	onOpen,
	onToggle,
	onEdit,
	onCancel,
	onRename,
	onDelete,
	deletion,
}: {
	item: Item;
	/** The songs holding the value: their covers mark the row, as an album's cover marks its own. */
	songs: readonly Track[];
	onPlay: () => void;
	unit: string;
	checked: boolean;
	/** Some value is selected, so every row shows its checkbox. */
	selecting: boolean;
	/** The most songs any value in this list has, so bars share one scale. */
	max: number;
	/** Its songs are showing in the side panel. */
	open: boolean;
	editing: boolean;
	busy: boolean;
	onOpen: () => void;
	onToggle: () => void;
	onEdit: () => void;
	onCancel: () => void;
	onRename: (to: string) => void;
	onDelete: () => void;
	deletion: ChangeDescription;
}) {
	return (
		<div className={cn(ROW, rowTint(checked, open))} {...{ [VALUE_ATTRIBUTE]: item.value }}>
			<input
				type="checkbox"
				checked={checked}
				onChange={onToggle}
				aria-label={`Select ${item.value}`}
				className={cn(
					"size-3.5 accent-primary @max-md/main:hidden focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100",
					!(checked || selecting) && "opacity-0",
				)}
			/>
			<ValueCover name={item.value} songs={songs} onPlay={onPlay} />
			{editing ? (
				<InlineInput
					className={NAME_FIELD}
					initial={item.value}
					label={`Rename ${item.value}`}
					parse={(v) => (v.trim() === "" ? null : v.trim())}
					onCommit={onRename}
					onCancel={onCancel}
				/>
			) : (
				<button
					type="button"
					onClick={onOpen}
					onDoubleClick={busy ? undefined : onEdit}
					data-hint={`Show songs with “${item.value}”. Double-click to rename.`}
					className={cn(
						"group/name min-w-0 pointer-coarse:min-h-11 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
						item.count === 0 && "text-muted-foreground",
					)}
				>
					<span
						className={cn(
							"block truncate group-hover/name:underline",
							item.count > 0 && "font-medium",
						)}
					>
						{item.value}
					</span>
					{songs.length > 0 && (
						<span className="block truncate text-muted-foreground text-xs tabular-nums">
							{reach(songs)}
						</span>
					)}
				</button>
			)}
			<span
				className="flex w-36 items-center justify-end @max-md/main:w-auto gap-2 text-muted-foreground text-xs tabular-nums"
				data-hint={`${item.count} ${unit}`}
			>
				{item.count > 0 && (
					<span
						aria-hidden="true"
						className="h-1 w-16 @max-md/main:hidden overflow-hidden rounded-full bg-muted"
					>
						<span
							className="block h-full rounded-full bg-primary/60"
							style={{ width: `${Math.max(6, (item.count / max) * 100)}%` }}
						/>
					</span>
				)}
				<UseCount count={item.count} />
			</span>
			<MoreButton
				label={`More for ${item.value}`}
				className="-mr-2 hidden size-11 text-muted-foreground pointer-coarse:inline-flex"
			/>
			<div className="flex pointer-coarse:hidden w-14 justify-end gap-0.5 opacity-0 focus-within:opacity-100 group-hover:opacity-100">
				<Button
					size="icon-xs"
					variant="ghost"
					aria-label={`Rename ${item.value}`}
					onClick={onEdit}
					disabled={busy || editing}
				>
					<Pencil />
				</Button>
				<ConfirmButton
					size="icon-xs"
					variant="ghost"
					aria-label={`Delete ${item.value}`}
					className="hover:text-destructive"
					destructive
					confirmLabel={deletion.button.label}
					consequence={deletion.button.consequence}
					onConfirm={onDelete}
					disabled={busy}
				>
					<Trash2 />
				</ConfirmButton>
			</div>
		</div>
	);
}

/**
 * What a question about a delete, rename or merge says. A button's question is titled by the
 * answer that does it, so `button` keeps that answer short enough to fit on the card and moves
 * the values it names into the text below.
 */
type ChangeDescription = {
	verb: string;
	action: string;
	consequence: string;
	button: { label: string; consequence: string };
};

/** The longest action an answer button spells out; a longer one says how many values instead. */
const BUTTON_ACTION_CHARS = 32;

function describeChange(
	pending: Pending,
	affected: number,
	items: Item[],
	rewritesFiles: boolean,
): ChangeDescription {
	const merge =
		pending.to !== null &&
		items.some((i) => same(i.value, pending.to ?? "") && !pending.from.includes(i.value));
	const names = pending.from.map((n) => `“${n}”`).join(", ");
	let verb: string;
	let subject: string;
	if (pending.to === null) {
		verb = "Delete";
		subject = names;
	} else if (merge || pending.from.length > 1) {
		verb = "Merge";
		subject = `${names} into “${pending.to}”`;
	} else {
		verb = "Rename";
		subject = `${names} to “${pending.to}”`;
	}
	const action = `${verb} ${subject}`;
	const consequence =
		(affected === 0
			? "No song uses this yet."
			: `Changes up to ${plural(affected, "song", "songs")}.`) +
		(rewritesFiles && affected > 0 ? " The tags inside the audio files are rewritten." : "") +
		(pending.to === null && affected > 0 ? " The value is removed from each of them." : "");
	const button =
		action.length <= BUTTON_ACTION_CHARS
			? { label: action, consequence }
			: {
					label: `${verb} ${plural(pending.from.length, "value", "values")}`,
					consequence: `${subject}. ${consequence}`,
				};
	return { verb, action, consequence, button };
}

function Confirm({
	pending,
	affected,
	items,
	rewritesFiles,
	onCancel,
	onConfirm,
}: {
	pending: Pending;
	affected: number;
	items: Item[];
	rewritesFiles: boolean;
	onCancel: () => void;
	onConfirm: () => void;
}) {
	const { verb, action, consequence } = describeChange(pending, affected, items, rewritesFiles);
	return (
		<ConfirmDialog
			title={`${action}?`}
			confirmLabel={verb}
			destructive={pending.to === null}
			onCancel={onCancel}
			onConfirm={onConfirm}
		>
			{consequence}
		</ConfirmDialog>
	);
}

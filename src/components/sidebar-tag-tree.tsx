import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
	ChevronRight,
	CircleDot,
	FileOutput,
	ListChecks,
	Paintbrush,
	PencilLine,
	Play,
	SmilePlus,
	Tag,
	Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import { InlineInput } from "#/components/inline-edit.tsx";
import { HiddenItems, ScopeMark } from "#/components/item-sharing.tsx";
import { type MenuEntry, RowMenu } from "#/components/menu.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { AddButton, NewRow } from "#/components/sidebar-create.tsx";
import { DropRow } from "#/components/sidebar-drop-row.tsx";
import { GroupHeading, RowCount } from "#/components/sidebar-parts.tsx";
import {
	CHEVRON,
	CHILD_PAD,
	chevronLeft,
	HOVER_ACTION,
	HOVER_END,
	pageRow,
	rowBase,
	rowClass,
	UNDER_HOVER_END,
	useRowMatch,
} from "#/components/sidebar-row.ts";
import { TagIconGlyph, useTagIcons } from "#/components/tag-icon.tsx";
import { usePlayer } from "#/context/player-context.ts";
import { useActionState } from "#/lib/action-state.ts";
import {
	createTag as createLibraryTag,
	listTags,
	migrateLibraryTags,
	setTagOneOf,
	type TagIcon as TagIconValue,
	type Tag as TagItem,
} from "#/lib/api.ts";
import { DROP_HOLD } from "#/lib/drag-drop.ts";
import { exportNameMenuLabel } from "#/lib/export-name.ts";
import { LIST_GROUP, LIST_WHOLE, LIST_WHOLE_ATTRIBUTE } from "#/lib/list-motion.ts";
import { askPageEdit, type PageEdit } from "#/lib/page-edit.ts";
import { startPainting } from "#/lib/paint-mode.ts";
import { refreshAfterTagMove, useTagMove, useTracks } from "#/lib/queries.ts";
import {
	type GroupRows,
	groupRows,
	onOpenTagPath,
	rowsShown,
	subtagRows,
} from "#/lib/sidebar-hold.ts";
import { buildTagTree, TAG_SEP, type TagNode, tagWithin, trackHasTag } from "#/lib/tag-tree.ts";
import { useItemSharing, useNewItemScope } from "#/lib/use-item-sharing.tsx";
import { unfoldOnRest } from "#/lib/use-ordered-list.ts";
import { useStoredFlag } from "#/lib/use-pane-width.ts";
import { tagKey, useTagDrops } from "#/lib/use-tag-drops.ts";
import { cn } from "#/lib/utils.ts";

/** A rename or delete waiting for a yes: `to` is the new full name, `null` deletes. */
type Ask = { from: string; to: string | null; count: number };

/** Merging a local tag into a shared one shows its songs to everyone. */
function sharesPrivate(tags: readonly TagItem[], from: string, to: string): boolean {
	const find = (name: string) => tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
	return find(from)?.scope === "local" && (find(to)?.scope ?? "shared") === "shared";
}

/** What a rename or delete in the sidebar tells the user before it runs. */
function askBody(ask: Ask, tags: readonly TagItem[]): string {
	if (ask.to === null) {
		return `${ask.count} ${ask.count === 1 ? "song loses" : "songs lose"} it, subtags too. The songs stay in your library.`;
	}
	const note = sharesPrivate(tags, ask.from, ask.to)
		? ` “${ask.from}” is only on this device: its ${ask.count} ${ask.count === 1 ? "song becomes" : "songs become"} visible to everyone on the destination.`
		: "";
	return `“${ask.to}” already exists, so its songs and these become one tag.${note}`;
}

const nonBlank = (v: string) => {
	const t = v.trim();
	return t === "" || t.includes(TAG_SEP) ? null : t;
};

/** Rename, merge and delete library tags from the sidebar, following the open tag page along. */
function useFollowingTagMove() {
	const navigate = useNavigate();
	const matchRoute = useRowMatch();
	const move = useTagMove();
	/** Moves the open tag's page with it, before the lists are read again (`useTagMove`). */
	const follow = (from: string, to: string | null) => () => {
		const open = matchRoute({ to: "/tags/$", fuzzy: true });
		const current = open ? (open._splat ?? "") : null;
		if (current === null || !tagWithin(current, from)) {
			return Promise.resolve();
		}
		return to === null
			? navigate({ to: "/" })
			: navigate({
					to: "/tags/$",
					params: { _splat: to + current.slice(from.length) },
					replace: true,
				});
	};
	return {
		...move,
		follow,
		mutate: ({ from, to }: { from: string; to: string | null }) =>
			move.mutate({ from, to, follow: follow(from, to) }),
	};
}

const OPEN_KEY = "manplay.sidebar.openTags";

function loadOpen(): Set<string> {
	try {
		const raw = localStorage.getItem(OPEN_KEY);
		return new Set(raw ? (JSON.parse(raw) as string[]) : []);
	} catch {
		return new Set();
	}
}

function saveOpen(open: ReadonlySet<string>) {
	try {
		localStorage.setItem(OPEN_KEY, JSON.stringify([...open]));
	} catch {
		// Remembering expanded tags is only a convenience.
	}
}

/** Library tags as a collapsible tree; clicking one opens its page. */
/** Opens or closes a tag's subtags; an empty slot for tags without any, so rows line up. */
/** The chevron in a tag row's left gutter, when the tag has subtags. */
function ExpandButton({
	node,
	open,
	pad,
	onToggle,
}: {
	node: TagNode;
	open: boolean;
	/** The row's left padding; the chevron sits just before its icon. */
	pad: number;
	onToggle: () => void;
}) {
	if (node.children.length === 0) {
		return null;
	}
	return (
		<button
			type="button"
			aria-label={open ? `Collapse ${node.label}` : `Expand ${node.label}`}
			aria-expanded={open}
			className={CHEVRON}
			style={{ left: chevronLeft(pad) }}
			onClick={onToggle}
		>
			<ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
		</button>
	);
}

/** A tag row's glyph and name, or only its own icon when it has one (the name is the hint). */
function SidebarTagLabel({ icon, label }: { icon: TagIconValue | undefined; label: string }) {
	if (icon === undefined) {
		return (
			<>
				<Tag className="size-4 shrink-0" />
				<span className="truncate">{label}</span>
			</>
		);
	}
	return (
		<span role="img" aria-label={label} className="flex h-5 min-w-4 items-center text-base">
			<TagIconGlyph icon={icon} className="[&.lucide]:size-4" />
			<span className="ml-2 hidden truncate pointer-coarse:inline text-sm">{label}</span>
		</span>
	);
}

/** Why the last thing dropped on a tag did not work: the first of `errors` there is. */
function DropError({ errors, shown }: { errors: readonly unknown[]; shown: boolean }) {
	const error = errors.find((e) => e != null);
	return shown && error !== undefined ? (
		<ErrorLine className="px-2">{String(error)}</ErrorLine>
	) : null;
}

/** "Icon…" and "Export as…" for a tag with a row of its own; each opens its page to edit it. */
function labelEntries(
	tag: Pick<TagItem, "icon" | "exportName"> | undefined,
	edit: (what: PageEdit) => void,
): MenuEntry[] {
	if (tag === undefined) {
		return [];
	}
	return [
		{
			label: tag.icon === null ? "Icon…" : "Change icon…",
			icon: <SmilePlus />,
			onSelect: () => edit("icon"),
		},
		{
			label: exportNameMenuLabel(tag.exportName),
			icon: <FileOutput />,
			onSelect: () => edit("export-name"),
		},
	];
}

/**
 * "One subtag per song" for a tag with subtags: a song then takes one of them at a time, so adding
 * one takes the others off. Pressed again, songs may have several. A level that is only there for
 * its subtags becomes a tag of its own first.
 */
function oneOfEntry(
	tag: Pick<TagItem, "oneOf"> | undefined,
	node: TagNode,
	toggle: (which: TagNode, on: boolean) => void,
): MenuEntry {
	if (node.children.length === 0) {
		return null;
	}
	const on = tag?.oneOf === true;
	return {
		label: on ? "Allow several subtags per song" : "One subtag per song",
		icon: on ? <ListChecks /> : <CircleDot />,
		onSelect: () => toggle(node, !on),
	};
}

/** Makes a tag's subtags one-of or ordinary, giving a level without a row of its own one first. */
async function setOneOf(node: TagNode, on: boolean): Promise<void> {
	let id = node.id;
	if (id === null) {
		await createLibraryTag(node.name);
		const made = (await listTags()).find((t) => t.name.toLowerCase() === node.name.toLowerCase());
		id = made?.id ?? null;
	}
	if (id === null) {
		throw new Error(`Could not make “${node.name}” a tag of its own`);
	}
	await setTagOneOf(id, on);
}

/** Turns "One subtag per song" on or off for a tag; why it could not, until the next try. */
function useOneOfToggle() {
	const queryClient = useQueryClient();
	const [error, setError] = useState<unknown>(null);
	const toggle = (node: TagNode, on: boolean) => {
		setError(null);
		void setOneOf(node, on)
			.catch(setError)
			.finally(() => queryClient.invalidateQueries({ queryKey: ["tags"] }));
	};
	return { toggle, error };
}

/** A tag is picked up with its subtags. */
const withSubtags = (row: HTMLElement) =>
	row.closest<HTMLElement>(`[${LIST_WHOLE_ATTRIBUTE}]`) ?? row;

export function SidebarTagTree() {
	const tags = useQuery({ queryKey: ["tags"], queryFn: listTags });
	const icons = useTagIcons();
	const sharing = useItemSharing();
	const hiddenTags = useMemo(() => (tags.data ?? []).filter((t) => t.hidden), [tags.data]);
	const tree = useMemo(() => buildTagTree((tags.data ?? []).filter((t) => !t.hidden)), [tags.data]);
	const [open, setOpen] = useState(loadOpen);
	const matchRoute = useRowMatch();
	const player = usePlayer();
	const tracks = useTracks();
	const move = useFollowingTagMove();
	const queryClient = useQueryClient();
	const remove = useActionState((name: string) => migrateLibraryTags([name], null), {
		removes: true,
		onDone: async (_, name) => {
			await move.follow(name, null)();
			await refreshAfterTagMove(queryClient);
		},
	});
	/** A node's own tag row, when it has one. */
	const rowOf = (n: TagNode) => (tags.data ?? []).find((t) => t.id === n.id);
	const oneOf = useOneOfToggle();
	const toggleOneOf = oneOf.toggle;
	const [renaming, setRenaming] = useState<string | null>(null);
	const [ask, setAsk] = useState<Ask | null>(null);
	const navigate = useNavigate();
	/** Creates an empty tag (inside `parent` when given), opens it, and shows it in the tree. */
	const newScope = useNewItemScope();
	const createTag = async (leaf: string, parent?: TagNode) => {
		const name = parent ? `${parent.name}${TAG_SEP}${leaf}` : leaf;
		await createLibraryTag(name, newScope.value);
		await queryClient.invalidateQueries({ queryKey: ["tags"] });
		await navigate({ to: "/tags/$", params: { _splat: name } });
	};
	/** Where a new tag is being named: "" at the top level, else its parent's key. */
	const [adding, setAdding] = useState<string | null>(null);
	const [closed, setClosed] = useStoredFlag("manplay.sidebar.tagsClosed");
	const [songsError, setSongsError] = useState<unknown>(null);
	const drops = useTagDrops({
		tags: tags.data ?? [],
		tree,
		isOpen: (key) => open.has(key),
		openTag: (key) => toggle(key),
		rename: (from, to) => move.mutateAsync({ from, to, follow: move.follow(from, to) }),
		askMerge: (from, to, count) => setAsk({ from, to, count }),
	});
	const openTagMatch = matchRoute({ to: "/tags/$", fuzzy: true });
	const openTag = openTagMatch ? (openTagMatch._splat ?? null) : null;
	const groupMode = groupRows(!closed, openTag !== null);
	const startTag = (parent: TagNode) => {
		const key = parent.name.toLowerCase();
		if (!open.has(key)) {
			toggle(key);
		}
		setAdding(key);
	};
	const newTagRow = (parent: TagNode | undefined, depth: number) => (
		<NewRow
			icon={<Tag />}
			indent={CHILD_PAD + depth * 14}
			placeholder={parent ? `New tag in ${parent.label}` : "Tag name"}
			parse={nonBlank}
			onCancel={() => {
				setAdding(null);
				newScope.reset();
			}}
			onCreate={(leaf) => createTag(leaf, parent)}
			scope={newScope.prop}
			tour="tag-name"
		/>
	);
	const songsWith = (name: string) => (tracks.data ?? []).filter((t) => trackHasTag(t, name));
	const rename = (n: TagNode, leaf: string) => {
		setRenaming(null);
		const cut = n.name.lastIndexOf(TAG_SEP);
		const to = cut < 0 ? leaf : `${n.name.slice(0, cut + 1)}${leaf}`;
		const taken = (tags.data ?? []).some(
			(t) =>
				t.name.toLowerCase() === to.toLowerCase() && t.name.toLowerCase() !== n.name.toLowerCase(),
		);
		if (taken) {
			setAsk({ from: n.name, to, count: n.trackCount });
		} else if (to !== n.name) {
			move.mutate({ from: n.name, to });
		}
	};

	const toggle = (key: string) =>
		setOpen((s) => {
			const next = new Set(s);
			if (!next.delete(key)) {
				next.add(key);
			}
			saveOpen(next);
			return next;
		});

	/** The tag rows to draw, `which` of `nodes`: a folded tag shows only the open tag's path. */
	const rows = (nodes: TagNode[], depth: number, parent: string, which: GroupRows = "all") => {
		const siblings = drops.ordered(nodes, parent);
		const siblingKeys = siblings.map(tagKey);
		return rowsShown(which, siblings, (n) => onOpenTagPath(n.name, openTag)).map((n) => {
			const key = n.name.toLowerCase();
			const isOpen = open.has(key);
			const childRows = subtagRows(which, n.name, isOpen, openTag);
			const active = !!matchRoute({ to: "/tags/$", params: { _splat: n.name } });
			const pad = CHILD_PAD + depth * 14;
			const opensBelow = isOpen && n.children.length > 0;
			return (
				<div
					key={key}
					{...LIST_GROUP}
					{...LIST_WHOLE}
					data-carried={drops.carriedTag === key}
					className="transition-opacity"
				>
					<RowMenu
						label={n.name}
						items={[
							{
								label: "Play",
								icon: <Play />,
								disabled: n.trackCount === 0,
								onSelect: () => player.play(songsWith(n.name), 0),
							},
							{
								label: "Paint songs with this tag",
								icon: <Paintbrush />,
								tour: "paint-item",
								onSelect: () => startPainting(n.name),
							},
							"separator",
							{ label: "Rename", icon: <PencilLine />, onSelect: () => setRenaming(key) },
							oneOfEntry(rowOf(n), n, toggleOneOf),
							...labelEntries(rowOf(n), (what) => {
								if (n.id !== null) {
									askPageEdit({ kind: "tag", id: n.id }, what);
								}
								void navigate({ to: "/tags/$", params: { _splat: n.name } });
							}),
							"separator",
							...(n.id === null
								? []
								: sharing.entries({ kind: "tag", id: n.id, name: n.name, scope: n.scope })),
							"separator",
							{
								label: "Delete…",
								icon: <Trash2 />,
								destructive: true,
								onSelect: () => setAsk({ from: n.name, to: null, count: n.trackCount }),
							},
						]}
					>
						<DropRow
							className={cn("group/row relative", rowClass(active))}
							songs={{ kind: "tag", name: n.name }}
							item={renaming === key ? undefined : { type: "tag", name: n.name, label: n.label }}
							pickUp={withSubtags}
							aimItem={drops.aimTag(n, opensBelow, siblingKeys)}
							dropItem={(payload, side, row) => drops.dropTag(payload, n, siblingKeys, side, row)}
							rest={drops.restOn(n)}
							onSongsError={setSongsError}
							tour="tag-row"
						>
							{renaming === key ? (
								<div
									className="flex min-w-0 flex-1 items-center gap-2 py-0.5"
									style={{ paddingLeft: `${pad}px` }}
								>
									<Tag className="size-4 shrink-0 text-muted-foreground" />
									<InlineInput
										initial={n.label}
										label={`Rename ${n.name}`}
										parse={nonBlank}
										onCancel={() => setRenaming(null)}
										onCommit={(leaf) => rename(n, leaf)}
									/>
								</div>
							) : (
								<Link
									to="/tags/$"
									params={{ _splat: n.name }}
									data-hint={n.name}
									className={rowBase}
									{...pageRow(n.label)}
									style={{ paddingLeft: `${pad}px` }}
									draggable={false}
								>
									<SidebarTagLabel icon={icons.get(key)} label={n.label} />
									<ScopeMark scope={n.scope} held={n.held} />
									{/* On hover the count gives way to + (new subtag), so every row's count lines up. */}
									<RowCount n={n.trackCount} className={UNDER_HOVER_END} />
								</Link>
							)}
							<AddButton
								label={`New tag in ${n.label}`}
								onClick={() => startTag(n)}
								className={HOVER_END}
							/>
							<ExpandButton node={n} open={isOpen} pad={pad} onToggle={() => toggle(key)} />
						</DropRow>
					</RowMenu>
					{adding === key && newTagRow(n, depth + 1)}
					{rows(n.children, depth + 1, key, childRows)}
				</div>
			);
		});
	};

	return (
		<div {...LIST_GROUP} {...DROP_HOLD} className="space-y-0.5">
			<GroupHeading
				label="Tags"
				icon={<Tag />}
				zone={drops.headingZone(unfoldOnRest(closed, () => setClosed(false)))}
				open={!closed}
				shown={groupMode !== "none"}
				onToggle={() => setClosed(!closed)}
				action={
					<AddButton
						label="New tag"
						tour="tag-add"
						className={HOVER_ACTION}
						onClick={() => {
							setClosed(false);
							setAdding("");
						}}
					/>
				}
			/>
			{groupMode === "all" && adding === "" && newTagRow(undefined, 0)}
			{rows(tree, 0, "", groupMode)}
			{groupMode === "all" && (
				<HiddenItems
					items={hiddenTags.map((t) => ({
						key: String(t.id),
						name: t.name,
						item: { kind: "tag", id: t.id, name: t.name, scope: t.scope ?? "shared" },
					}))}
					onUnhide={sharing.unhide}
				/>
			)}
			{sharing.dialogs}
			{move.isError && <ErrorLine className="px-2">{String(move.error)}</ErrorLine>}
			<DropError errors={[oneOf.error]} shown />

			<DropError errors={[songsError, drops.error]} shown={!move.isError} />
			{remove.state.phase === "failed" && (
				<ErrorLine className="px-2">{String(remove.state.error)}</ErrorLine>
			)}
			{ask && (
				<ConfirmDialog
					title={
						ask.to === null ? `Delete tag “${ask.from}”?` : `Merge “${ask.from}” into “${ask.to}”?`
					}
					confirmLabel={ask.to === null ? "Delete tag" : "Merge"}
					destructive={ask.to === null}
					busy={move.isPending || remove.pending}
					// Asked from a row's menu or as a rename commits, never by a button of its own: a
					// right-click that landed on the row's + or chevron must not turn that into the question.
					morph={false}
					onCancel={() => setAsk(null)}
					onConfirm={() => {
						if (ask.to === null) {
							void remove.start(ask.from);
						} else {
							move.mutate({ from: ask.from, to: ask.to });
						}
						setAsk(null);
					}}
				>
					{askBody(ask, tags.data ?? [])}
				</ConfirmDialog>
			)}
		</div>
	);
}

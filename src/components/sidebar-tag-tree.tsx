import { Link } from "@tanstack/react-router";
import { ChevronRight, Tag } from "lucide-react";
import { useMemo, useState } from "react";
import { InlineInput } from "#/components/inline-edit.tsx";
import { HiddenItems, ScopeMark } from "#/components/item-sharing.tsx";
import { RowMenu } from "#/components/menu.tsx";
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
	listRow,
	pageRow,
	rowBase,
	rowClass,
	UNDER_HOVER_END,
	usePerformedList,
	useRowMatch,
} from "#/components/sidebar-row.ts";
import { TagIconGlyph, useTagIcons } from "#/components/tag-icon.tsx";
import type { TagIcon as TagIconValue } from "#/lib/api.ts";
import { DROP_HOLD } from "#/lib/drag-drop.ts";
import { LIST_GROUP, LIST_WHOLE, LIST_WHOLE_ATTRIBUTE } from "#/lib/list-motion.ts";
import { tagOfKey } from "#/lib/perform-browse.ts";
import {
	type GroupRows,
	groupRows,
	onOpenTagPath,
	rowsShown,
	subtagRows,
} from "#/lib/sidebar-hold.ts";
import { tagHierarchy } from "#/lib/tag-display.ts";
import { buildTagTree, parseTagLeaf, type TagNode } from "#/lib/tag-tree.ts";
import { useNewItemScope } from "#/lib/use-item-sharing.tsx";
import { unfoldOnRest } from "#/lib/use-ordered-list.ts";
import { useStoredFlag } from "#/lib/use-pane-width.ts";
import { tagKey, useTagDrops } from "#/lib/use-tag-drops.ts";
import { useTagMenu } from "#/lib/use-tag-menu.tsx";
import { cn } from "#/lib/utils.ts";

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

/** A tag is picked up with its subtags. */
const withSubtags = (row: HTMLElement) =>
	row.closest<HTMLElement>(`[${LIST_WHOLE_ATTRIBUTE}]`) ?? row;

/** Library tags as a collapsible tree; clicking one opens its page. */
export function SidebarTagTree() {
	const [renaming, setRenaming] = useState<string | null>(null);
	const menu = useTagMenu({ onRename: (n) => setRenaming(n.name.toLowerCase()), paints: true });
	const { tags } = menu;
	const icons = useTagIcons();
	const hiddenTags = useMemo(() => (tags.data ?? []).filter((t) => t.hidden), [tags.data]);
	const tree = useMemo(() => buildTagTree((tags.data ?? []).filter((t) => !t.hidden)), [tags.data]);
	const [open, setOpen] = useState(loadOpen);
	const matchRoute = useRowMatch();
	const performed = usePerformedList();
	const newScope = useNewItemScope();
	/** Where a new tag is being named: "" at the top level, else its parent's key. */
	const [adding, setAdding] = useState<string | null>(null);
	const [closed, setClosed] = useStoredFlag("manplay.sidebar.tagsClosed");
	const [songsError, setSongsError] = useState<unknown>(null);
	const drops = useTagDrops({
		tags: tags.data ?? [],
		tree,
		isOpen: (key) => open.has(key),
		openTag: (key) => toggle(key),
		rename: menu.moveTo,
		askMerge: menu.askMerge,
	});
	const openTagMatch = matchRoute({ to: "/tags/$", fuzzy: true });
	const pageTag = openTagMatch ? (openTagMatch._splat ?? null) : null;
	const openTag = performed === null ? pageTag : tagOfKey(performed);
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
			parse={parseTagLeaf}
			onCancel={() => {
				setAdding(null);
				newScope.reset();
			}}
			onCreate={(leaf) => menu.create(leaf, newScope.value, parent?.name)}
			scope={newScope.prop}
			tour="tag-name"
		/>
	);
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
			const tagRow = listRow(
				performed,
				`tag:${n.name}`,
				{ to: "/tags/$", params: { _splat: n.name } } as const,
				!!matchRoute({ to: "/tags/$", params: { _splat: n.name } }),
			);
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
					<RowMenu label={n.name} items={menu.entries(n)}>
						<DropRow
							className={cn("group/row relative", rowClass(tagRow.current))}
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
										parse={parseTagLeaf}
										onCancel={() => setRenaming(null)}
										onCommit={(leaf) => {
											setRenaming(null);
											menu.rename(n, leaf);
										}}
									/>
								</div>
							) : (
								<Link
									{...tagRow.link}
									data-hint={tagHierarchy(n.name)}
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
								className={cn(HOVER_END, "pointer-coarse:hidden")}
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
					onUnhide={menu.unhide}
				/>
			)}
			{menu.dialogs}
			{menu.error != null && <ErrorLine className="px-2">{String(menu.error)}</ErrorLine>}
			<DropError errors={[songsError, drops.error]} shown={menu.error == null} />
		</div>
	);
}

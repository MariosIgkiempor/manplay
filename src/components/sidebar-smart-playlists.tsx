import { Link } from "@tanstack/react-router";
import { Popover, PopoverTrigger } from "@ui-sdk/react/popover";
import { Folder, FolderPlus, Layers, Sparkles } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { GroupByForm } from "#/components/group-by-form.tsx";
import { HiddenItems, ScopeMark } from "#/components/item-sharing.tsx";
import { RowMenu } from "#/components/menu.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { AddButton, NewRow } from "#/components/sidebar-create.tsx";
import { DropRow } from "#/components/sidebar-drop-row.tsx";
import { FoldButton, GroupHeading } from "#/components/sidebar-parts.tsx";
import {
	CHILD_PAD,
	childPad,
	HOVER_END,
	ICON_BUTTON,
	listRow,
	pageRow,
	rowBase,
	rowClass,
	usePerformedList,
} from "#/components/sidebar-row.ts";
import {
	type FoldRowDrag,
	SmartFolderRow,
	SmartGroupRow,
} from "#/components/sidebar-smart-folder.tsx";
import { SmartName } from "#/components/smart-naming.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import type { SmartComputedNode, SmartFolderKind, SmartListing, SmartListNode } from "#/lib/api.ts";
import { DROP_HOLD } from "#/lib/drag-drop.ts";
import { LIST_GROUP, LIST_WHOLE, LIST_WHOLE_ATTRIBUTE } from "#/lib/list-motion.ts";
import { setSmartFoldOpen, useOpenSmartFolds } from "#/lib/open-smart-folds.ts";
import { groupRows } from "#/lib/sidebar-hold.ts";
import {
	FOLDER_NAME_REFUSAL,
	parseFolderName,
	shareableFolder,
} from "#/lib/smart-folder-entries.tsx";
import { computedNameParts, nameText, namingIcons } from "#/lib/smart-name.ts";
import {
	computedRowKey,
	rowOfList,
	type SmartFoldKey,
	type SmartRowNode,
	type SmartTagNode,
	shownRows,
	smartFoldKey,
	smartRowKey,
	smartRows,
} from "#/lib/smart-rows.ts";
import { TOUR_KEEP_CLEAR, tourTarget } from "#/lib/tutorial-script.ts";
import { unfoldOnRest } from "#/lib/use-ordered-list.ts";
import { useStoredFlag } from "#/lib/use-pane-width.ts";
import { useCreateSmartFolder, useCreateSmartPlaylist, useSmartRowTree } from "#/lib/use-smart.ts";
import { useSmartDrops } from "#/lib/use-smart-drops.ts";
import { shareableSmart, useSmartPlaylistMenu } from "#/lib/use-smart-playlist-menu.tsx";
import { cn } from "#/lib/utils.ts";

const NO_NODES: readonly SmartRowNode[] = [];

/** A folder is picked up with what it holds. */
const withContents = (row: HTMLElement) =>
	row.closest<HTMLElement>(`[${LIST_WHOLE_ATTRIBUTE}]`) ?? row;

/** A row whose name as drawn says less than the whole of it: only some of its tags, or their icons. */
const saidInFull = (name: string) => ({ "aria-label": name, "data-hint": name });

/** Whether the name is made of several tags, so that a template can put them in another order. */
const namedAfterSeveralTags = ({ nameParts }: SmartListing) =>
	nameParts.filter((part) => "tag" in part).length > 1;

/** What starts something new in the section, in reach while the heading is pointed at. */
function NewButtons({
	onFolder,
	onGroupBy,
	onPlaylist,
}: {
	onFolder: () => void;
	onGroupBy: (name: string, kind: SmartFolderKind) => Promise<unknown>;
	onPlaylist: () => void;
}) {
	const [grouping, setGrouping] = useState(false);
	return (
		<span
			className={cn(
				HOVER_END,
				"flex items-center focus-within:opacity-100 has-data-tour-lit:opacity-100 pointer-coarse:opacity-100",
				grouping && "opacity-100",
			)}
		>
			<button
				type="button"
				aria-label="New folder"
				data-hint="New folder"
				onClick={onFolder}
				className={cn(ICON_BUTTON, "size-5 pointer-coarse:size-10")}
			>
				<FolderPlus />
			</button>
			<Popover open={grouping} onOpenChange={setGrouping}>
				<PopoverTrigger
					render={
						<button
							type="button"
							aria-label="New group by"
							data-hint="New group by"
							{...tourTarget("group-by-add")}
							className={cn(ICON_BUTTON, "size-5 pointer-coarse:size-10")}
						/>
					}
				>
					<Layers />
				</PopoverTrigger>
				<GrowPopup align="start" overlap={20} title="Group by" className="w-96 p-3">
					<GroupByForm
						onSave={({ name, by }) => onGroupBy(name, { kind: "grouped", by: [...by] })}
						onDone={() => setGrouping(false)}
					/>
				</GrowPopup>
			</Popover>
			<AddButton
				label="New smart playlist"
				tour="smart-add"
				className="pointer-coarse:size-10"
				onClick={onPlaylist}
			/>
		</span>
	);
}

/**
 * Smart playlists in the sidebar, in their folders: rules kept in the library, songs worked out
 * live. Folders open in place.
 */
export function SidebarSmartPlaylists() {
	const menu = useSmartPlaylistMenu();
	const { list } = menu;
	const performedList = usePerformedList();
	const create = useCreateSmartPlaylist();
	const createFolder = useCreateSmartFolder();
	const [closed, setClosed] = useStoredFlag("manplay.sidebar.smartClosed");
	const [addingFolder, setAddingFolder] = useState(false);
	const [folderError, setFolderError] = useState<unknown>(null);
	const everything = list.data ?? [];
	const byId = new Map(everything.map((p) => [p.id, p]));
	const tree = useSmartRowTree().data ?? NO_NODES;
	const drops = useSmartDrops(tree);
	const openFolds = useOpenSmartFolds();
	const allRows = useMemo(() => smartRows(tree), [tree]);
	// A tag's row is the current one for either of its playlists.
	const performed = performedList && (rowOfList(allRows, performedList)?.key ?? performedList);
	const openKey = rowOfList(allRows, menu.openKey)?.key ?? menu.openKey;
	const current = performed ?? openKey;
	const which = groupRows(
		!closed,
		allRows.some((row) => row.key === current),
	);
	const shown = new Set(shownRows(allRows, which, openFolds, current).map((row) => row.key));
	const error = create.error ?? menu.error ?? drops.error ?? folderError;
	const makeFolder = async (name: string, kind: SmartFolderKind) => {
		const id = await createFolder.mutateAsync({ name, kind });
		setSmartFoldOpen(`folder:${id}`, true);
	};

	const listRowOf = (node: SmartListNode, depth: number, drag: Omit<FoldRowDrag, "pickUp">) => {
		const p = byId.get(node.id);
		if (p === undefined) {
			return null;
		}
		const row = listRow(
			performed,
			`smart:${p.id}`,
			{ to: "/smart/$id", params: { id: String(p.id) } } as const,
			openKey === `smart:${p.id}`,
		);
		return (
			<RowMenu label={p.name} items={menu.entries(p)}>
				<DropRow
					className={rowClass(row.current)}
					carried={drag.carried}
					songs={{ kind: "smart", name: p.name }}
					item={{ type: "smart", key: `smart:${p.id}`, label: p.name }}
					tour={namedAfterSeveralTags(p) ? "smart-row" : undefined}
					aimItem={drag.aim}
					dropItem={drag.drop}
				>
					<Link
						{...row.link}
						className={rowBase}
						{...pageRow(p.name)}
						{...(namingIcons(p.naming) ? saidInFull(p.name) : {})}
						style={{ paddingLeft: childPad(depth) }}
						draggable={false}
					>
						<Sparkles className="size-4 shrink-0 opacity-70" />
						{/* The row's hint says the whole name, so its tags give none of their own. `h-5`: a tag's icon
						    would make the row taller than its neighbours. */}
						<span className="pointer-events-none h-5 min-w-0 truncate">
							<SmartName parts={node.labelParts} icons={namingIcons(p.naming)} />
						</span>
						<ScopeMark scope={p.scope ?? "shared"} held={p.held ?? false} />
					</Link>
				</DropRow>
			</RowMenu>
		);
	};

	/**
	 * The row of a playlist a "Group by" folder works out: opened and saved as one's own, no more.
	 * `fold` unfolds what is under it.
	 */
	const computedRowOf = (
		{ key, nameParts, rules }: SmartComputedNode,
		depth: number,
		drag: Omit<FoldRowDrag, "pickUp">,
		fold?: ReactNode,
	) => {
		const name = nameText(computedNameParts(rules));
		const rowKey = computedRowKey(key);
		const row = listRow(
			performed,
			rowKey,
			{ to: "/smart/computed/$key", params: { key } } as const,
			openKey === rowKey,
		);
		return (
			<RowMenu label={name} items={menu.computedEntries(rules)}>
				<DropRow
					className={cn("relative", rowClass(row.current))}
					songs={{ kind: "smart", name }}
					aimItem={drag.aim}
					dropItem={drag.drop}
					tour={fold === undefined ? undefined : "smart-group"}
				>
					<Link
						{...row.link}
						className={rowBase}
						{...pageRow(name)}
						{...saidInFull(name)}
						style={{ paddingLeft: childPad(depth) }}
						draggable={false}
					>
						<Sparkles className="size-4 shrink-0 opacity-70" />
						<span className="pointer-events-none h-5 min-w-0 truncate">
							<SmartName parts={nameParts} icons />
						</span>
					</Link>
					{fold}
				</DropRow>
			</RowMenu>
		);
	};

	/** What a tag with subtags has on its playlist's row: the arrow that unfolds them. */
	const subtagsFold = (node: SmartTagNode, depth: number) => {
		const fold = smartFoldKey(node);
		const open = openFolds.has(fold);
		return (
			<FoldButton
				label={node.name}
				open={open}
				pad={childPad(depth)}
				onToggle={() => setSmartFoldOpen(fold, !open)}
			/>
		);
	};

	/** The rows of `nodes`, what the folder keyed `parent` holds, that show. */
	const rowsOf = (
		nodes: readonly SmartRowNode[],
		parent: SmartFoldKey | null,
		depth: number,
	): ReactNode => {
		const level = drops.ordered(nodes, parent).filter((node) => shown.has(smartRowKey(node)));
		const siblings = level.map(smartRowKey);
		return level.map((node) => {
			const key = smartRowKey(node);
			const drag = {
				carried: drops.carried === key,
				aim: drops.aimAt(node, parent, siblings),
				drop: drops.dropOn(node),
				rest: drops.restOn(node),
			};
			if (node.type === "list") {
				return <div key={key}>{listRowOf(node, depth, drag)}</div>;
			}
			if (node.type === "computed") {
				return <div key={key}>{computedRowOf(node, depth, drag)}</div>;
			}
			const fold = { depth, drag: { ...drag, pickUp: withContents } };
			return (
				<div key={key} {...LIST_GROUP} {...LIST_WHOLE} className="space-y-0.5">
					{node.type === "folder" && (
						<SmartFolderRow
							node={node}
							scopeEntry={menu.folderScopeEntry(shareableFolder(node))}
							onError={setFolderError}
							{...fold}
						/>
					)}
					{node.type === "group" && <SmartGroupRow node={node} {...fold} />}
					{node.type === "tag" &&
						computedRowOf(node.playlists.withSubtags, depth, drag, subtagsFold(node, depth))}
					{rowsOf(node.children, smartFoldKey(node), depth + 1)}
				</div>
			);
		});
	};

	return (
		<div {...LIST_GROUP} {...DROP_HOLD} {...TOUR_KEEP_CLEAR} className="space-y-0.5">
			<GroupHeading
				label="Smart playlists"
				zone={drops.headingZone(unfoldOnRest(closed, () => setClosed(false)))}
				icon={<Sparkles />}
				open={!closed}
				shown={which !== "none"}
				onToggle={() => setClosed(!closed)}
				action={
					<NewButtons
						onFolder={() => {
							setClosed(false);
							setAddingFolder(true);
						}}
						onGroupBy={async (name, kind) => {
							await makeFolder(name, kind);
							setClosed(false);
						}}
						onPlaylist={() => {
							setClosed(false);
							create.mutate();
						}}
					/>
				}
			/>
			{rowsOf(tree, null, 0)}
			{which === "all" && addingFolder && (
				<NewRow
					icon={<Folder />}
					indent={CHILD_PAD}
					placeholder="Folder name"
					parse={parseFolderName}
					refusal={FOLDER_NAME_REFUSAL}
					onCancel={() => setAddingFolder(false)}
					onCreate={(name) => makeFolder(name, { kind: "hand" })}
				/>
			)}
			{which === "all" && (
				<HiddenItems
					items={everything
						.filter((p) => p.hidden)
						.map((p) => ({ key: String(p.id), name: p.name, item: shareableSmart(p) }))}
					onUnhide={menu.unhide}
				/>
			)}
			{menu.dialogs}
			{error != null && <ErrorLine className="px-2">{String(error)}</ErrorLine>}
		</div>
	);
}

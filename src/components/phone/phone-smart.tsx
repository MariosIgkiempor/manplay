import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, Folder, FolderInput, FolderUp, Layers, Sparkles } from "lucide-react";
import { type ComponentProps, type ReactNode, useMemo, useState } from "react";
import { GroupByForm } from "#/components/group-by-form.tsx";
import { ScopeMark } from "#/components/item-sharing.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { type MenuEntry, RowMenu } from "#/components/menu.tsx";
import { EmptyState, Page } from "#/components/page.tsx";
import { Cover } from "#/components/page-header.tsx";
import { FormSheet, SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { PhoneListRow, PhoneListSection } from "#/components/phone/phone-list.tsx";
import { CHIP, CHIP_OFF, SubtagChips } from "#/components/phone/tag-chip.tsx";
import { SmartFoldName, smartFoldIcon } from "#/components/sidebar-smart-folder.tsx";
import { SmartName } from "#/components/smart-naming.tsx";
import { useLeavePage } from "#/context/phone-nav.ts";
import type {
	ComputedKey,
	SmartComputedNode,
	SmartListing,
	SmartListNode,
	SmartRules,
} from "#/lib/api.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { setSmartFoldOpen, useOpenSmartFolds } from "#/lib/open-smart-folds.ts";
import { askName, nonBlankName } from "#/lib/phone-name.ts";
import { useTracks } from "#/lib/queries.ts";
import {
	FOLDER_NAME_REFUSAL,
	parseFolderName,
	shareableFolder,
	smartFolderEntries,
} from "#/lib/smart-folder-entries.tsx";
import { namingIcons } from "#/lib/smart-name.ts";
import {
	isSmartFold,
	type SmartFolderRowNode,
	type SmartFoldKey,
	type SmartFoldNode,
	type SmartGroupRowNode,
	type SmartMoves,
	type SmartRowKey,
	type SmartRowNode,
	type SmartTagNode,
	smartFoldKey,
	smartMovesFor,
	smartRowKey,
	smartRows,
} from "#/lib/smart-rows.ts";
import {
	type SmartMove,
	useCreateSmartFolder,
	useDeleteSmartFolder,
	useMoveSmartItem,
	useRenameSmartFolder,
	useSetSmartFolderGroupBy,
	useSmartPreview,
	useSmartRowTree,
} from "#/lib/use-smart.ts";
import { useSmartPlaylistMenu } from "#/lib/use-smart-playlist-menu.tsx";
import { cn } from "#/lib/utils.ts";

const SUBTAG_CHIP = cn(CHIP, CHIP_OFF, "select-none");

/** The square a playlist's cover fills in its row. */
export const LIST_ART = "size-9 rounded-md shadow-none";

/** The rows that move something in the tree, which a computer does by dragging it. */
function moveEntry(moves: SmartMoves, move: (to: SmartMove) => void): MenuEntry {
	const { up, down, into } = moves;
	if (up === null && down === null && into.length === 0) {
		return null;
	}
	return {
		label: "Move",
		icon: <FolderInput />,
		items: [
			up && { label: "Up", icon: <ArrowUp />, onSelect: () => move(up) },
			down && { label: "Down", icon: <ArrowDown />, onSelect: () => move(down) },
			"separator",
			...into.map(({ path, move: to }) => ({
				label: path === null ? "Top level" : path.join(" › "),
				icon: path === null ? <FolderUp /> : <Folder />,
				onSelect: () => move(to),
			})),
		],
	};
}

/** The sheet that asks what a "Group by" folder groups by; `folder` is null for a new one. */
interface Grouping {
	open: boolean;
	folder: SmartFolderRowNode | null;
}

/**
 * What a phone does with smart playlists and their folders wherever it shows them, a list and
 * their own pages. Render `dialogs` once. A folder deleted on its own page is left first
 * (`onDelete`), so what goes is the page, not what it showed.
 */
export function usePhoneSmartMenu({ onDelete }: { onDelete?: () => Promise<void> } = {}) {
	const menu = useSmartPlaylistMenu({
		onRename: (p) =>
			askName({
				title: "Rename smart playlist",
				initial: p.name,
				parse: nonBlankName,
				onName: (name) => menu.rename(p, name),
			}),
	});
	const tree = useSmartRowTree();
	const rows = useMemo(() => smartRows(tree.data ?? []), [tree.data]);
	const { move } = useMoveSmartItem();
	const create = useCreateSmartFolder();
	const rename = useRenameSmartFolder();
	const setGroupBy = useSetSmartFolderGroupBy();
	const remove = useDeleteSmartFolder();
	const [grouping, setGrouping] = useState<Grouping>({ open: false, folder: null });
	const doneGrouping = () => setGrouping((was) => ({ ...was, open: false }));
	/** `all` with Move added; deleting stays last, in a block of its own. */
	const withMove = (all: readonly MenuEntry[], key: SmartRowKey): MenuEntry[] => [
		...all.slice(0, -1),
		moveEntry(smartMovesFor(rows, key), move),
		"separator",
		...all.slice(-1),
	];

	const entries = (p: SmartListing) => withMove(menu.entries(p), `smart:${p.id}`);
	/** What can be done to a folder; nothing to a group in one, which tags make. */
	const foldEntries = (node: SmartFoldNode): MenuEntry[] => {
		if (node.type !== "folder") {
			return [];
		}
		const all = smartFolderEntries(node, {
			rename: () =>
				askName({
					title: "Rename folder",
					initial: node.name,
					parse: parseFolderName,
					refusal: FOLDER_NAME_REFUSAL,
					onName: (name) => rename.mutateAsync({ id: node.id, name }),
				}),
			groupBy: () => setGrouping({ open: true, folder: node }),
			scope: menu.folderScopeEntry(shareableFolder(node)),
			remove: async () => {
				await onDelete?.();
				remove.mutate(node.id);
			},
		});
		return withMove(all, smartFoldKey(node));
	};
	const newFolders: MenuEntry[] = [
		{
			label: "Smart playlist folder",
			icon: <Folder />,
			onSelect: () =>
				askName({
					title: "New folder",
					parse: parseFolderName,
					refusal: FOLDER_NAME_REFUSAL,
					onName: (name) => create.mutateAsync({ name, kind: { kind: "hand" } }),
				}),
		},
		{
			label: "“Group by” folder…",
			icon: <Layers />,
			onSelect: () => setGrouping({ open: true, folder: null }),
		},
	];
	const { folder } = grouping;
	return {
		...menu,
		tree,
		entries,
		foldEntries,
		/** What makes a new folder, one filled by hand or one that groups by tags. */
		newFolders,
		dialogs: (
			<>
				{menu.dialogs}
				<FormSheet open={grouping.open} title="Group by" onClose={doneGrouping}>
					<GroupByForm
						{...(folder?.kind.kind === "grouped" && {
							folder: { name: folder.name, by: folder.kind.by },
						})}
						onSave={({ name, by }) =>
							folder === null
								? create.mutateAsync({ name, kind: { kind: "grouped", by: [...by] } })
								: setGroupBy.mutateAsync({ id: folder.id, by })
						}
						onDone={doneGrouping}
					/>
				</FormSheet>
			</>
		),
	};
}

type PhoneSmartMenu = ReturnType<typeof usePhoneSmartMenu>;

/** A playlist by the songs its rules pick: one of the user's own, or one worked out. */
function SmartRow({
	rules,
	...row
}: Omit<ComponentProps<typeof PhoneListRow>, "art" | "count"> & {
	rules: SmartRules;
}) {
	const library = useTracks().data;
	const picked = useSmartPreview(rules).data;
	const songs = useMemo(() => {
		const ids = new Set(picked?.trackIds);
		return (library ?? []).filter((t) => ids.has(t.id));
	}, [library, picked]);
	return (
		<PhoneListRow
			{...row}
			art={<Cover tracks={songs} fallback={<Sparkles />} className={LIST_ART} />}
			count={picked?.trackIds.length}
		/>
	);
}

const labelOf = (node: SmartRowNode) => (node.type === "list" ? node.label : node.name);

const computedLink = (key: ComputedKey) =>
	({ to: "/smart/computed/$key", params: { key } }) as const;
const foldLink = (node: SmartFoldNode) =>
	({ to: "/smart/folder/$", params: { _splat: smartFoldKey(node) } }) as const;

/** The tile of a folder or group, as small as a tree's rows. */
const FOLD_TILE =
	"grid size-9 shrink-0 place-items-center rounded-md bg-foreground/[0.06] text-base text-muted-foreground [&_svg]:size-4";

interface SmartTreeProps {
	playlists: readonly SmartListing[];
	menu: PhoneSmartMenu;
	depth: number;
}

/** Whether a folder, group or tag shows what is under it, and what shows or hides it. */
function useSmartFold(key: SmartFoldKey) {
	const open = useOpenSmartFolds().has(key);
	return { open, onToggle: () => setSmartFoldOpen(key, !open) };
}

/** A folder or group: no page of its own, so a press anywhere shows what it holds under it. */
function SmartFoldRows({
	node,
	...tree
}: SmartTreeProps & { node: SmartFolderRowNode | SmartGroupRowNode }) {
	const fold = useSmartFold(smartFoldKey(node));
	return (
		<>
			<PhoneListRow
				tree={{ depth: tree.depth, fold }}
				art={<span className={FOLD_TILE}>{smartFoldIcon(node)}</span>}
				name={node.name}
				display={<SmartFoldName node={node} />}
				mark={node.type === "folder" && <ScopeMark scope={node.scope} held={false} />}
				facts={node.children.length === 0 ? "Empty" : undefined}
				count={undefined}
				entries={tree.menu.foldEntries(node)}
			/>
			{fold.open && <PhoneSmartRows {...tree} nodes={node.children} depth={tree.depth + 1} />}
		</>
	);
}

/** A tag with subtags: the row opens its playlist, and its chevron shows theirs under it. */
function SmartTagRows({ node, ...tree }: SmartTreeProps & { node: SmartTagNode }) {
	const fold = useSmartFold(smartFoldKey(node));
	const { key, rules } = node.playlists.withSubtags;
	return (
		<>
			<SmartRow
				link={computedLink(key)}
				tree={{ depth: tree.depth, fold }}
				name={node.name}
				display={<SmartName parts={node.nameParts} icons />}
				rules={rules}
				entries={tree.menu.computedEntries(rules)}
			/>
			{fold.open && <PhoneSmartRows {...tree} nodes={node.children} depth={tree.depth + 1} />}
		</>
	);
}

/** A playlist with nothing under it: one of the user's own, or one worked out. */
function SmartListRow({
	node,
	playlists,
	menu,
	depth,
}: SmartTreeProps & { node: SmartListNode | SmartComputedNode }) {
	const place = { depth, fold: null };
	if (node.type === "computed") {
		return (
			<SmartRow
				link={computedLink(node.key)}
				tree={place}
				name={node.name}
				display={<SmartName parts={node.nameParts} icons />}
				rules={node.rules}
				entries={menu.computedEntries(node.rules)}
			/>
		);
	}
	const playlist = playlists.find((p) => p.id === node.id);
	return (
		playlist && (
			<SmartRow
				link={{ to: "/smart/$id", params: { id: String(playlist.id) } }}
				tree={place}
				name={node.label}
				display={<SmartName parts={node.labelParts} icons={namingIcons(playlist.naming)} />}
				mark={<ScopeMark scope={playlist.scope ?? "shared"} held={playlist.held ?? false} />}
				rules={playlist.rules}
				entries={menu.entries(playlist)}
			/>
		)
	);
}

/**
 * The smart playlists' tree, unfolded in place: a folder or group shows what it holds under it
 * wherever it is pressed; a tag with subtags opens its playlist, and its chevron shows theirs.
 */
export function PhoneSmartRows({
	nodes,
	depth = 0,
	...tree
}: Omit<SmartTreeProps, "depth"> & { nodes: readonly SmartRowNode[]; depth?: number }) {
	return nodes.map((node) => {
		const key = smartRowKey(node);
		if (node.type === "folder" || node.type === "group") {
			return <SmartFoldRows key={key} node={node} {...tree} depth={depth} />;
		}
		return node.type === "tag" ? (
			<SmartTagRows key={key} node={node} {...tree} depth={depth} />
		) : (
			<SmartListRow key={key} node={node} {...tree} depth={depth} />
		);
	});
}

/** A subtag as a chip: its playlist with how many songs it picks. */
function PlaylistChip({
	playlist: { key, rules },
	name,
}: {
	playlist: SmartComputedNode;
	name: ReactNode;
}) {
	const count = useSmartPreview(rules).data?.trackIds.length;
	return (
		<Link {...computedLink(key)} draggable={false} className={SUBTAG_CHIP}>
			{name}
			<span className="text-muted-foreground tabular-nums">{count?.toLocaleString()}</span>
		</Link>
	);
}

/**
 * The subtags of a tag (`nodes`) as chips on the page of its playlist, as a tag's own page has them.
 * One hidden here has no playlist: it opens the page of its subtags.
 */
export function PhoneSubtagLists({ nodes }: { nodes: readonly SmartRowNode[] }) {
	const { computedEntries } = useSmartPlaylistMenu();
	return (
		<SubtagChips>
			{nodes.map((node) => {
				if (node.type === "list" || node.type === "folder") {
					return null;
				}
				const key = smartRowKey(node);
				const name = <SmartName parts={node.nameParts} icons />;
				if (node.type === "group") {
					return (
						<Link key={key} {...foldLink(node)} draggable={false} className={SUBTAG_CHIP}>
							{name}
						</Link>
					);
				}
				const playlist = node.type === "tag" ? node.playlists.withSubtags : node;
				return (
					<RowMenu
						key={key}
						label={node.name}
						items={computedEntries(playlist.rules)}
						sheetHead={<SheetHead title={node.name} />}
						className="shrink-0"
					>
						<PlaylistChip playlist={playlist} name={name} />
					</RowMenu>
				);
			})}
		</SubtagChips>
	);
}

/** The page of a folder of smart playlists, or of a group in one, by its key (`SmartFoldKey`). */
export function PhoneSmartFolder({ foldKey }: { foldKey: string }) {
	const navigate = useNavigate();
	const leavePage = useLeavePage();
	const menu = usePhoneSmartMenu({
		onDelete: () => leavePage(() => navigate({ to: "/playlists" })),
	});
	const list = useListMotion();
	const folder = smartRows(menu.tree.data ?? []).find((row) => row.fold === foldKey)?.node;
	return (
		<Page
			title={folder === undefined ? "Folder" : labelOf(folder)}
			menu={folder?.type === "folder" ? menu.foldEntries(folder) : []}
		>
			<Loaded
				queries={[menu.tree, menu.list]}
				what="this folder"
				placeholder={<ListPlaceholder rows={6} />}
			>
				{(_, playlists) => {
					if (folder === undefined || !isSmartFold(folder)) {
						return <EmptyState kind="gone" title="This folder is gone" />;
					}
					return folder.children.length === 0 ? (
						<EmptyState icon={<Sparkles />} title="No playlists in this folder" />
					) : (
						<div ref={list}>
							<PhoneListSection label={folder.name} titled={false}>
								<PhoneSmartRows nodes={folder.children} playlists={playlists} menu={menu} />
							</PhoneListSection>
						</div>
					);
				}}
			</Loaded>
			{menu.dialogs}
		</Page>
	);
}

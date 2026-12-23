import { Link, useNavigate } from "@tanstack/react-router";
import {
	ArrowDown,
	ArrowUp,
	Ellipsis,
	Folder,
	FolderInput,
	FolderUp,
	Layers,
	Sparkles,
} from "lucide-react";
import { type ComponentProps, type ReactNode, useMemo, useState } from "react";
import { GroupByForm } from "#/components/group-by-form.tsx";
import { ScopeMark } from "#/components/item-sharing.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { type MenuEntry, RowMenu } from "#/components/menu.tsx";
import { EmptyState, Page } from "#/components/page.tsx";
import { Cover } from "#/components/page-header.tsx";
import { FormSheet, SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { RoundButton } from "#/components/phone/phone-buttons.tsx";
import { PhoneListRow, PhoneListSection } from "#/components/phone/phone-list.tsx";
import { CHIP, CHIP_OFF, SubtagChips } from "#/components/phone/tag-chip.tsx";
import { SmartFoldName, smartFoldIcon } from "#/components/sidebar-smart-folder.tsx";
import { SmartName } from "#/components/smart-naming.tsx";
import { useLeavePage } from "#/context/phone-nav.ts";
import type { ComputedKey, SmartComputedNode, SmartListing, SmartRules } from "#/lib/api.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import { askName, nonBlankName } from "#/lib/phone-name.ts";
import { useTracks } from "#/lib/queries.ts";
import {
	FOLDER_NAME_REFUSAL,
	parseFolderName,
	smartFolderEntries,
} from "#/lib/smart-folder-entries.tsx";
import { namingIcons } from "#/lib/smart-name.ts";
import {
	isSmartFold,
	type SmartFolderRowNode,
	type SmartFoldNode,
	type SmartGroupRowNode,
	type SmartMoves,
	type SmartRowKey,
	type SmartRowNode,
	smartFoldKey,
	smartMovesFor,
	smartRowKey,
	smartRows,
} from "#/lib/smart-rows.ts";
import { describeRules } from "#/lib/smart-rules.ts";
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
export const LIST_ART = "size-12 rounded-md shadow-none";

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
	facts = describeRules(rules),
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
			facts={facts}
			count={picked?.trackIds.length}
		/>
	);
}

const labelOf = (node: SmartRowNode) => (node.type === "list" ? node.label : node.name);
const labelsOf = (nodes: readonly SmartRowNode[]) => nodes.map(labelOf).join(", ");

const computedLink = (key: ComputedKey) =>
	({ to: "/smart/computed/$key", params: { key } }) as const;
const foldLink = (node: SmartFoldNode) =>
	({ to: "/smart/folder/$", params: { _splat: smartFoldKey(node) } }) as const;

function SmartFoldRow({
	node,
	entries,
}: {
	node: SmartFolderRowNode | SmartGroupRowNode;
	entries: readonly MenuEntry[];
}) {
	return (
		<PhoneListRow
			link={foldLink(node)}
			art={
				<span className="grid size-12 shrink-0 place-items-center rounded-md bg-foreground/[0.06] text-muted-foreground text-xl [&_svg]:size-5">
					{smartFoldIcon(node)}
				</span>
			}
			name={node.name}
			display={<SmartFoldName node={node} />}
			facts={labelsOf(node.children) || "Empty"}
			count={undefined}
			entries={entries}
		/>
	);
}

/**
 * One level of the smart playlists' tree: a folder or group opens a page of what it holds, a tag
 * with subtags its playlist's, which has them (`PhoneSubtagLists`).
 */
export function PhoneSmartRows({
	nodes,
	playlists,
	menu,
}: {
	nodes: readonly SmartRowNode[];
	playlists: readonly SmartListing[];
	menu: PhoneSmartMenu;
}) {
	return nodes.map((node) => {
		if (node.type === "folder" || node.type === "group") {
			return <SmartFoldRow key={smartRowKey(node)} node={node} entries={menu.foldEntries(node)} />;
		}
		if (node.type === "tag") {
			const { key, rules } = node.playlists.withSubtags;
			return (
				<SmartRow
					key={smartRowKey(node)}
					link={computedLink(key)}
					name={node.name}
					display={<SmartName parts={node.nameParts} icons />}
					facts={labelsOf(node.children)}
					rules={rules}
					entries={menu.computedEntries(rules)}
				/>
			);
		}
		if (node.type === "computed") {
			return (
				<SmartRow
					key={smartRowKey(node)}
					link={computedLink(node.key)}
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
					key={smartRowKey(node)}
					link={{ to: "/smart/$id", params: { id: String(playlist.id) } }}
					name={node.label}
					display={<SmartName parts={node.labelParts} icons={namingIcons(playlist.naming)} />}
					mark={<ScopeMark scope={playlist.scope ?? "shared"} held={playlist.held ?? false} />}
					rules={playlist.rules}
					entries={menu.entries(playlist)}
				/>
			)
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
	const entries = folder?.type === "folder" ? menu.foldEntries(folder) : [];
	return (
		<Page
			title={folder === undefined ? "Folder" : labelOf(folder)}
			actions={
				entries.length > 0 && (
					<RoundButton
						label="More actions"
						onPress={() => openPhoneMenu({ kind: "entries", name: "More actions", entries })}
					>
						<Ellipsis />
					</RoundButton>
				)
			}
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

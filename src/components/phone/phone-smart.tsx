import { useNavigate } from "@tanstack/react-router";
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
import { type ComponentProps, useMemo, useState } from "react";
import { GroupByForm } from "#/components/group-by-form.tsx";
import { ScopeMark } from "#/components/item-sharing.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import type { MenuEntry } from "#/components/menu.tsx";
import { EmptyState, Page } from "#/components/page.tsx";
import { Cover } from "#/components/page-header.tsx";
import { FormSheet } from "#/components/phone/bottom-sheet.tsx";
import { RoundButton } from "#/components/phone/phone-buttons.tsx";
import { PhoneListRow, PhoneListSection } from "#/components/phone/phone-list.tsx";
import { smartFoldIcon } from "#/components/sidebar-smart-folder.tsx";
import { SmartName } from "#/components/smart-naming.tsx";
import { useLeavePage } from "#/context/phone-nav.ts";
import type { SmartFolderNode, SmartListing, SmartNode, SmartRules } from "#/lib/api.ts";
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
	type SmartFoldNode,
	type SmartMoves,
	type SmartRowKey,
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
	useSmartTree,
} from "#/lib/use-smart.ts";
import { useSmartPlaylistMenu } from "#/lib/use-smart-playlist-menu.tsx";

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
	folder: SmartFolderNode | null;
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
	const tree = useSmartTree();
	const rows = useMemo(() => smartRows(tree.data ?? []), [tree.data]);
	const { move } = useMoveSmartItem();
	const create = useCreateSmartFolder();
	const rename = useRenameSmartFolder();
	const setGroupBy = useSetSmartFolderGroupBy();
	const remove = useDeleteSmartFolder();
	const [grouping, setGrouping] = useState<Grouping>({ open: false, folder: null });
	const doneGrouping = () => setGrouping((was) => ({ ...was, open: false }));
	const moveOf = (key: SmartRowKey) => moveEntry(smartMovesFor(rows, key), move);

	const entries = (p: SmartListing): MenuEntry[] => {
		const all = menu.entries(p);
		// Deleting stays last, in a block of its own.
		return [...all.slice(0, -1), moveOf(`smart:${p.id}`), "separator", ...all.slice(-1)];
	};
	/** What can be done to a folder; nothing to a group in one, which tags make. */
	const foldEntries = (node: SmartFoldNode): MenuEntry[] => {
		if (node.type === "group") {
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
		return [...all.slice(0, -1), moveOf(smartFoldKey(node)), "separator", ...all.slice(-1)];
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
}: Pick<ComponentProps<typeof PhoneListRow>, "link" | "name" | "display" | "mark" | "entries"> & {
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
			facts={describeRules(rules)}
			count={picked?.trackIds.length}
		/>
	);
}

const labelOf = (node: SmartNode) => (node.type === "list" ? node.label : node.name);

function SmartFoldRow({ node, entries }: { node: SmartFoldNode; entries: readonly MenuEntry[] }) {
	return (
		<PhoneListRow
			link={{ to: "/smart/folder/$", params: { _splat: smartFoldKey(node) } }}
			art={
				<span className="grid size-12 shrink-0 place-items-center rounded-md bg-foreground/[0.06] text-muted-foreground [&_svg]:size-5">
					{smartFoldIcon(node)}
				</span>
			}
			name={node.name}
			display={node.type === "group" ? <SmartName parts={node.nameParts} icons /> : undefined}
			facts={node.children.map(labelOf).join(", ") || "Empty"}
			count={undefined}
			entries={entries}
		/>
	);
}

/** One level of the smart playlists' tree: a folder or group opens a page of what it holds. */
export function PhoneSmartRows({
	nodes,
	playlists,
	menu,
}: {
	nodes: readonly SmartNode[];
	playlists: readonly SmartListing[];
	menu: PhoneSmartMenu;
}) {
	return nodes.map((node) => {
		if (isSmartFold(node)) {
			return <SmartFoldRow key={smartRowKey(node)} node={node} entries={menu.foldEntries(node)} />;
		}
		if (node.type === "computed") {
			return (
				<SmartRow
					key={smartRowKey(node)}
					link={{ to: "/smart/computed/$key", params: { key: node.key } }}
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

/** The page of a folder of smart playlists, or of a group in one, by its key (`SmartFoldKey`). */
export function PhoneSmartFolder({ foldKey }: { foldKey: string }) {
	const navigate = useNavigate();
	const leavePage = useLeavePage();
	const menu = usePhoneSmartMenu({
		onDelete: () => leavePage(() => navigate({ to: "/playlists" })),
	});
	const list = useListMotion();
	const folder = smartRows(menu.tree.data ?? []).find((row) => row.key === foldKey)?.node;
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

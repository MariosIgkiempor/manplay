import { Sparkles } from "lucide-react";
import { useMemo } from "react";
import { ScopeMark } from "#/components/item-sharing.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import type { MenuEntry } from "#/components/menu.tsx";
import { EmptyState, Page } from "#/components/page.tsx";
import { Cover } from "#/components/page-header.tsx";
import { PhoneListRow, PhoneListSection } from "#/components/phone/phone-list.tsx";
import { smartFoldIcon } from "#/components/sidebar-smart-folder.tsx";
import type { SmartListing, SmartNode } from "#/lib/api.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { askName, nonBlankName } from "#/lib/phone-name.ts";
import { useTracks } from "#/lib/queries.ts";
import { type SmartFoldNode, smartFoldKey, smartRowKey, smartRows } from "#/lib/smart-rows.ts";
import { describeRules } from "#/lib/smart-rules.ts";
import { useSmartPreview, useSmartTree } from "#/lib/use-smart.ts";
import { useSmartPlaylistMenu } from "#/lib/use-smart-playlist-menu.tsx";

/** The square a playlist's cover fills in its row. */
export const LIST_ART = "size-12 rounded-md shadow-none";

/** What a phone does with a smart playlist wherever it shows one, a list and its own page. */
export function usePhoneSmartMenu() {
	const menu = useSmartPlaylistMenu({
		onRename: (p) =>
			askName({
				title: "Rename smart playlist",
				initial: p.name,
				parse: nonBlankName,
				onName: (name) => menu.rename(p, name),
			}),
	});
	return menu;
}

function SmartRow({
	playlist,
	label,
	entries,
}: {
	playlist: SmartListing;
	/** Its name without what the folders it is in say. */
	label: string;
	entries: readonly MenuEntry[];
}) {
	const library = useTracks().data;
	const picked = useSmartPreview(playlist.rules).data;
	const songs = useMemo(() => {
		const ids = new Set(picked?.trackIds);
		return (library ?? []).filter((t) => ids.has(t.id));
	}, [library, picked]);
	return (
		<PhoneListRow
			link={{ to: "/smart/$id", params: { id: String(playlist.id) } }}
			art={<Cover tracks={songs} fallback={<Sparkles />} className={LIST_ART} />}
			name={label}
			mark={<ScopeMark scope={playlist.scope ?? "shared"} held={playlist.held ?? false} />}
			facts={describeRules(playlist.rules)}
			count={picked?.trackIds.length}
			entries={entries}
		/>
	);
}

const labelOf = (node: SmartNode) => (node.type === "list" ? node.label : node.name);

function SmartFoldRow({ node }: { node: SmartFoldNode }) {
	return (
		<PhoneListRow
			link={{ to: "/smart/folder/$", params: { _splat: smartFoldKey(node) } }}
			art={
				<span className="grid size-12 shrink-0 place-items-center rounded-md bg-foreground/[0.06] text-muted-foreground [&_svg]:size-5">
					{smartFoldIcon(node)}
				</span>
			}
			name={node.name}
			facts={node.children.map(labelOf).join(", ")}
			count={undefined}
			entries={[]}
		/>
	);
}

/** One level of the smart playlists' tree: a folder or group opens a page of what it holds. */
export function PhoneSmartRows({
	nodes,
	playlists,
	entries,
}: {
	nodes: readonly SmartNode[];
	playlists: readonly SmartListing[];
	entries: (playlist: SmartListing) => readonly MenuEntry[];
}) {
	return nodes.map((node) => {
		if (node.type !== "list") {
			return <SmartFoldRow key={smartRowKey(node)} node={node} />;
		}
		const playlist = playlists.find((p) => p.id === node.id);
		return (
			playlist && (
				<SmartRow
					key={smartRowKey(node)}
					playlist={playlist}
					label={node.label}
					entries={entries(playlist)}
				/>
			)
		);
	});
}

/** The page of a folder of smart playlists, or of a group in one, by its key (`SmartFoldKey`). */
export function PhoneSmartFolder({ foldKey }: { foldKey: string }) {
	const tree = useSmartTree();
	const menu = usePhoneSmartMenu();
	const list = useListMotion();
	const folder = smartRows(tree.data ?? []).find((row) => row.key === foldKey)?.node;
	return (
		<Page title={folder === undefined ? "Folder" : labelOf(folder)}>
			<Loaded
				queries={[tree, menu.list]}
				what="this folder"
				placeholder={<ListPlaceholder rows={6} />}
			>
				{(_, playlists) => {
					if (folder === undefined || folder.type === "list") {
						return <EmptyState kind="gone" title="This folder is gone" />;
					}
					return folder.children.length === 0 ? (
						<EmptyState icon={<Sparkles />} title="No smart playlists in this folder" />
					) : (
						<div ref={list}>
							<PhoneListSection label={folder.name} titled={false}>
								<PhoneSmartRows
									nodes={folder.children}
									playlists={playlists}
									entries={menu.entries}
								/>
							</PhoneListSection>
						</div>
					);
				}}
			</Loaded>
			{menu.dialogs}
		</Page>
	);
}

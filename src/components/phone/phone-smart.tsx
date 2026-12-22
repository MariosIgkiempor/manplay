import { Sparkles } from "lucide-react";
import { type ComponentProps, useMemo } from "react";
import { ScopeMark } from "#/components/item-sharing.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { EmptyState, Page } from "#/components/page.tsx";
import { Cover } from "#/components/page-header.tsx";
import { PhoneListRow, PhoneListSection } from "#/components/phone/phone-list.tsx";
import { smartFoldIcon } from "#/components/sidebar-smart-folder.tsx";
import type { SmartListing, SmartNode, SmartRules } from "#/lib/api.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { askName, nonBlankName } from "#/lib/phone-name.ts";
import { useTracks } from "#/lib/queries.ts";
import {
	isSmartFold,
	type SmartFoldNode,
	smartFoldKey,
	smartRowKey,
	smartRows,
} from "#/lib/smart-rows.ts";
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

/** A playlist by the songs its rules pick: one of the user's own, or one worked out. */
function SmartRow({
	link,
	name,
	mark,
	rules,
	entries,
}: Pick<ComponentProps<typeof PhoneListRow>, "link" | "name" | "mark" | "entries"> & {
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
			link={link}
			art={<Cover tracks={songs} fallback={<Sparkles />} className={LIST_ART} />}
			name={name}
			mark={mark}
			facts={describeRules(rules)}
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
	menu,
}: {
	nodes: readonly SmartNode[];
	playlists: readonly SmartListing[];
	menu: Pick<ReturnType<typeof usePhoneSmartMenu>, "entries" | "computedEntries">;
}) {
	return nodes.map((node) => {
		if (isSmartFold(node)) {
			return <SmartFoldRow key={smartRowKey(node)} node={node} />;
		}
		if (node.type === "computed") {
			return (
				<SmartRow
					key={smartRowKey(node)}
					link={{ to: "/smart/computed/$key", params: { key: node.key } }}
					name={node.name}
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

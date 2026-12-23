import { Link } from "@tanstack/react-router";
import { ListMusic } from "lucide-react";
import { useState } from "react";
import { InlineInput } from "#/components/inline-edit.tsx";
import { HiddenItems, ScopeMark } from "#/components/item-sharing.tsx";
import { RowMenu } from "#/components/menu.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { AddButton, NewRow } from "#/components/sidebar-create.tsx";
import { DropRow } from "#/components/sidebar-drop-row.tsx";
import { GroupHeading, RowCount } from "#/components/sidebar-parts.tsx";
import {
	CHILD_PAD,
	HOVER_ACTION,
	listRow,
	pageRow,
	rowBase,
	rowClass,
	usePerformedList,
} from "#/components/sidebar-row.ts";
import type { Playlist } from "#/lib/api.ts";
import type { DragPayload } from "#/lib/drag-drop.ts";
import { DROP_HOLD } from "#/lib/drag-drop.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { groupRows, rowsShown } from "#/lib/sidebar-hold.ts";
import { type OrderList, playlistOrderKey } from "#/lib/sidebar-order.ts";
import { useNewItemScope } from "#/lib/use-item-sharing.tsx";
import { unfoldOnRest, useOrderedList } from "#/lib/use-ordered-list.ts";
import { useStoredFlag } from "#/lib/use-pane-width.ts";
import { shareablePlaylist, usePlaylistMenu } from "#/lib/use-playlist-menu.tsx";

const nonBlank = (v: string) => (v.trim() === "" ? null : v.trim());

const PLAYLISTS: OrderList = { kind: "playlists" };
const playlistKey = playlistOrderKey;
const movedPlaylist = (payload: DragPayload) => (payload.type === "playlist" ? payload.key : null);

/** Library playlists in the sidebar; right-click one to play, rename, duplicate or delete it. */
export function SidebarPlaylists() {
	const [renaming, setRenaming] = useState<number | null>(null);
	const menu = usePlaylistMenu({ onRename: (p) => setRenaming(p.id) });
	const { playlists, openId } = menu;
	const performed = usePerformedList();
	const rowOf = (p: Playlist) =>
		listRow(
			performed,
			`playlist:${p.id}`,
			{ to: "/playlists/$id", params: { id: String(p.id) } } as const,
			p.id === openId,
		);
	const [adding, setAdding] = useState(false);
	const [closed, setClosed] = useStoredFlag("manplay.sidebar.playlistsClosed");
	const newScope = useNewItemScope();
	const everything = playlists.data ?? [];
	const all = everything.filter((p) => !p.hidden);
	const hidden = everything.filter((p) => p.hidden);
	const order = useOrderedList(PLAYLISTS, all, playlistKey, movedPlaylist);
	const [dropError, setDropError] = useState<unknown>(null);
	const isOpen = (p: Playlist) => rowOf(p).current;
	const rows = groupRows(!closed, all.some(isOpen));
	const shown = rows !== "none";
	const shownAll = rows === "all";
	const error = menu.error ?? dropError;

	return (
		<div {...LIST_GROUP} {...DROP_HOLD} className="space-y-0.5">
			<GroupHeading
				label="Playlists"
				zone={unfoldOnRest(closed, () => setClosed(false))}
				icon={<ListMusic />}
				open={!closed}
				shown={shown}
				onToggle={() => setClosed(!closed)}
				action={
					<AddButton
						label="New playlist"
						tour="playlist-add"
						className={HOVER_ACTION}
						onClick={() => {
							setClosed(false);
							setAdding(true);
						}}
					/>
				}
			/>
			{rowsShown(rows, order.shown, isOpen).map((p) => (
				<RowMenu key={p.id} label={p.name} items={menu.entries(p)}>
					<DropRow
						className={rowClass(isOpen(p))}
						carried={order.isCarried(playlistKey(p))}
						songs={{ kind: "playlist", id: p.id, name: p.name }}
						item={
							renaming === p.id
								? undefined
								: { type: "playlist", key: playlistKey(p), label: p.name }
						}
						aimItem={order.aimAt(playlistKey(p))}
						dropItem={order.dropAt(playlistKey(p))}
						onSongsError={setDropError}
						tour="playlist-row"
					>
						{renaming === p.id ? (
							<div
								className="flex min-w-0 flex-1 items-center gap-2 py-0.5"
								style={{ paddingLeft: CHILD_PAD }}
							>
								<ListMusic className="size-4 shrink-0 text-muted-foreground" />
								<InlineInput
									initial={p.name}
									label={`Rename ${p.name}`}
									parse={nonBlank}
									onCancel={() => setRenaming(null)}
									onCommit={(name) => {
										setRenaming(null);
										menu.rename(p, name);
									}}
								/>
							</div>
						) : (
							<Link
								{...rowOf(p).link}
								className={rowBase}
								{...pageRow(p.name)}
								style={{ paddingLeft: CHILD_PAD }}
								onDoubleClick={() => setRenaming(p.id)}
								draggable={false}
							>
								<ListMusic className="size-4 shrink-0 opacity-70" />
								<span className="min-w-0 truncate">{p.name}</span>
								<ScopeMark scope={p.scope ?? "shared"} held={p.held ?? false} />
								<RowCount n={p.trackCount} />
							</Link>
						)}
					</DropRow>
				</RowMenu>
			))}
			{shownAll && adding && (
				<NewRow
					icon={<ListMusic />}
					indent={CHILD_PAD}
					placeholder="Playlist name"
					parse={(v) => v.trim() || null}
					onCancel={() => {
						setAdding(false);
						newScope.reset();
					}}
					scope={newScope.prop}
					tour="playlist-name"
					onCreate={(name) => menu.create(name, newScope.value)}
				/>
			)}
			{shownAll && (
				<HiddenItems
					items={hidden.map((p) => ({
						key: String(p.id),
						name: p.name,
						item: shareablePlaylist(p),
					}))}
					onUnhide={menu.unhide}
				/>
			)}
			{menu.dialogs}
			{error != null && <ErrorLine className="px-2">{String(error)}</ErrorLine>}
		</div>
	);
}

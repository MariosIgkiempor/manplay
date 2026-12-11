import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { CloudDownload, Copy, FileOutput, ListMusic, PencilLine, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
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
	pageRow,
	rowBase,
	rowClass,
	useRowMatch,
} from "#/components/sidebar-row.ts";
import { usePlayer } from "#/context/player-context.ts";
import { useActionState } from "#/lib/action-state.ts";
import {
	addToPlaylist,
	createPlaylist,
	deletePlaylist,
	listPlaylists,
	type Playlist,
	playlistTracks,
	renamePlaylist,
} from "#/lib/api.ts";
import type { DragPayload } from "#/lib/drag-drop.ts";
import { DROP_HOLD } from "#/lib/drag-drop.ts";
import { exportNameMenuLabel } from "#/lib/export-name.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { askPageEdit } from "#/lib/page-edit.ts";
import { useLibraryHome, useSetPlaylistKept } from "#/lib/queries.ts";
import { groupRows, rowsShown } from "#/lib/sidebar-hold.ts";
import { type OrderList, playlistOrderKey } from "#/lib/sidebar-order.ts";
import { useItemSharing, useNewItemScope } from "#/lib/use-item-sharing.tsx";
import { unfoldOnRest, useOrderedList } from "#/lib/use-ordered-list.ts";
import { useStoredFlag } from "#/lib/use-pane-width.ts";

const nonBlank = (v: string) => (v.trim() === "" ? null : v.trim());

const PLAYLISTS: OrderList = { kind: "playlists" };
const playlistKey = playlistOrderKey;
const movedPlaylist = (payload: DragPayload) => (payload.type === "playlist" ? payload.key : null);

/** The first free "<name> copy", "<name> copy 2", … */
function copyName(name: string, taken: readonly Playlist[]): string {
	const names = new Set(taken.map((p) => p.name.toLowerCase()));
	let candidate = `${name} copy`;
	for (let n = 2; names.has(candidate.toLowerCase()); n++) {
		candidate = `${name} copy ${n}`;
	}
	return candidate;
}

function usePlaylistActions() {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const player = usePlayer();
	const refresh = () => queryClient.invalidateQueries({ queryKey: ["playlists"] });
	const songsOf = (id: number) =>
		queryClient.fetchQuery({
			queryKey: ["playlist-tracks", id],
			queryFn: () => playlistTracks(id),
		});
	return {
		play: async (p: Playlist) => player.play(await songsOf(p.id), 0),
		rename: useMutation({
			mutationFn: ({ id, name }: { id: number; name: string }) => renamePlaylist(id, name),
			onSettled: refresh,
		}),
		duplicate: useMutation({
			mutationFn: async ({ p, all }: { p: Playlist; all: readonly Playlist[] }) => {
				const songs = await songsOf(p.id);
				const id = await createPlaylist(copyName(p.name, all));
				await addToPlaylist(
					id,
					songs.map((t) => t.id),
				);
				return id;
			},
			onSuccess: async (id) => {
				await refresh();
				await navigate({ to: "/playlists/$id", params: { id: String(id) } });
			},
		}),
		remove: useActionState(({ id }: { id: number; open: boolean }) => deletePlaylist(id), {
			removes: true,
			// Its open page leaves first, so what scrolls away is the playlist, not a nameless one.
			onDone: async (_, { id, open }) => {
				if (open) {
					await navigate({ to: "/" });
				}
				queryClient.removeQueries({ queryKey: ["playlist-tracks", id] });
				await refresh();
			},
		}),
	};
}

/** Library playlists in the sidebar; right-click one to play, rename, duplicate or delete it. */
export function SidebarPlaylists() {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const matchRoute = useRowMatch();
	const playlists = useQuery({ queryKey: ["playlists"], queryFn: listPlaylists });
	const actions = usePlaylistActions();
	const [renaming, setRenaming] = useState<number | null>(null);
	const [adding, setAdding] = useState(false);
	const [deleting, setDeleting] = useState<Playlist | null>(null);
	const [closed, setClosed] = useStoredFlag("manplay.sidebar.playlistsClosed");
	const sharing = useItemSharing();
	const streaming = useLibraryHome().data?.kind === "target";
	const setKept = useSetPlaylistKept();
	const newScope = useNewItemScope();
	const everything = playlists.data ?? [];
	const all = everything.filter((p) => !p.hidden);
	const hidden = everything.filter((p) => p.hidden);
	const order = useOrderedList(PLAYLISTS, all, playlistKey, movedPlaylist);
	const [dropError, setDropError] = useState<unknown>(null);
	const m = matchRoute({ to: "/playlists/$id" });
	const active = m ? Number(m.id) : null;
	const rows = groupRows(!closed, active !== null);
	const shown = rows !== "none";
	const shownAll = rows === "all";
	const error =
		[actions.rename, actions.duplicate].find((x) => x.isError)?.error ??
		actions.remove.error ??
		sharing.error ??
		dropError;
	const itemOf = (p: Playlist) => ({
		kind: "playlist" as const,
		id: p.id,
		name: p.name,
		scope: p.scope ?? "shared",
	});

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
					onCreate={async (name) => {
						const id = await createPlaylist(name, newScope.value);
						await queryClient.invalidateQueries({ queryKey: ["playlists"] });
						await navigate({ to: "/playlists/$id", params: { id: String(id) } });
					}}
				/>
			)}
			{rowsShown(rows, order.shown, (p) => p.id === active).map((p) => (
				<RowMenu
					key={p.id}
					label={p.name}
					items={[
						{
							label: "Play",
							icon: <Play />,
							disabled: p.trackCount === 0,
							onSelect: () => void actions.play(p),
						},
						"separator",
						{ label: "Rename", icon: <PencilLine />, onSelect: () => setRenaming(p.id) },
						{
							label: "Duplicate",
							icon: <Copy />,
							disabled: actions.duplicate.isPending,
							onSelect: () => actions.duplicate.mutate({ p, all: everything }),
						},
						{
							label: exportNameMenuLabel(p.exportName),
							icon: <FileOutput />,
							onSelect: () => {
								askPageEdit({ kind: "playlist", id: p.id }, "export-name");
								void navigate({ to: "/playlists/$id", params: { id: String(p.id) } });
							},
						},
						"separator",
						streaming && {
							label: p.kept ? "Stop keeping songs on this device" : "Keep songs on this device",
							icon: <CloudDownload />,
							onSelect: () => setKept.mutate({ id: p.id, kept: !p.kept }),
						},
						...sharing.entries(itemOf(p)),
						"separator",
						{
							label: "Delete…",
							icon: <Trash2 />,
							destructive: true,
							onSelect: () => setDeleting(p),
						},
					]}
				>
					<DropRow
						className={rowClass(active === p.id)}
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
										actions.rename.mutate({ id: p.id, name });
									}}
								/>
							</div>
						) : (
							<Link
								to="/playlists/$id"
								params={{ id: String(p.id) }}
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
			{shownAll && (
				<HiddenItems
					items={hidden.map((p) => ({ key: String(p.id), name: p.name, item: itemOf(p) }))}
					onUnhide={sharing.unhide}
				/>
			)}
			{sharing.dialogs}
			{error != null && <ErrorLine className="px-2">{String(error)}</ErrorLine>}
			{deleting && (
				<ConfirmDialog
					title={`Delete playlist “${deleting.name}”?`}
					confirmLabel="Delete playlist"
					destructive
					onCancel={() => setDeleting(null)}
					onConfirm={() => {
						const { id } = deleting;
						setDeleting(null);
						void actions.remove.start({ id, open: active === id });
					}}
				>
					The songs stay in your library.
				</ConfirmDialog>
			)}
		</div>
	);
}

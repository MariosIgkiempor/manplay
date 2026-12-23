import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import {
	Folder,
	FolderInput,
	FolderPlus,
	ListMusic,
	ListPlus,
	ListX,
	Music,
	PencilLine,
	Plus,
	Trash2,
	X,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import { InlineInput } from "#/components/inline-edit.tsx";
import { ListBar } from "#/components/list-bar.tsx";
import { type MenuEntry, RowMenu } from "#/components/menu.tsx";
import { EmptyLine, EmptyState, ErrorLine, Page } from "#/components/page.tsx";
import { CollectionHeader, Cover, PageHeader } from "#/components/page-header.tsx";
import { PanelHeader } from "#/components/panel-header.tsx";
import { SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { PhoneLink } from "#/components/phone/phone-rows.tsx";
import { Group, Screen } from "#/components/screen.tsx";
import { SongList } from "#/components/song-list.tsx";
import { Button } from "#/components/ui/button.tsx";
import { MenuPopup, MenuRoot } from "#/components/ui/popup.tsx";
import { useSayFailed } from "#/context/undo-context.ts";
import {
	type Track,
	type UsbEdit,
	type UsbLibrary,
	type UsbLibraryFormat,
	type UsbPlaylist,
	type UsbTrack,
	usbEditPlaylists,
} from "#/lib/api.ts";
import { foldText } from "#/lib/compare-text.ts";
import { duration } from "#/lib/format.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { occurrenceKeys } from "#/lib/occurrence-keys.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import { askName, nonBlankName } from "#/lib/phone-name.ts";
import { useTracks } from "#/lib/queries.ts";
import { freeName, moveTargets, playlistTree, usbAsTracks, within } from "#/lib/usb-library.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { useSwapMotion } from "#/lib/use-swap-motion.ts";
import { refreshDrives } from "#/lib/use-usb.ts";
import { cn } from "#/lib/utils.ts";

type View = { kind: "all" } | { kind: "playlist"; id: number };

const plural = (n: number, one: string, many: string) =>
	`${n.toLocaleString()} ${n === 1 ? one : many}`;
const nonBlank = (v: string) => (v.trim() === "" ? null : v.trim());

/** Sends one edit to the drive and shows the library it returns straight away. */
function useUsbEdit(mount: string) {
	const queryClient = useQueryClient();
	const sayFailed = useSayFailed();
	return useMutation({
		mutationFn: (edit: UsbEdit) => usbEditPlaylists(mount, edit),
		onError: sayFailed("Could not change the drive"),
		// Every library on the drive follows the edit, so all of them are read again.
		onSuccess: () => refreshDrives(queryClient),
	});
}

/**
 * The changes to a drive's playlists: what each can be asked to do, the name being typed, and the
 * question before one is deleted. `onCreated` and `onDeleted` follow with the view.
 */
function usePlaylistEdits({
	mount,
	library,
	editable,
	onCreated,
	onDeleted,
}: {
	mount: string;
	library: UsbLibrary;
	editable: boolean;
	onCreated?: ((id: number) => void) | undefined;
	onDeleted?: ((gone: ReadonlySet<number>) => void) | undefined;
}) {
	const [renaming, setRenaming] = useState<number | null>(null);
	const [deleting, setDeleting] = useState<UsbPlaylist | null>(null);
	const edit = useUsbEdit(mount);
	const phone = usePhoneLayout();
	const onRenamed = ({ id }: Pick<UsbPlaylist, "id">, name: string | null) => {
		setRenaming(null);
		if (name !== null) {
			edit.mutate({ kind: "rename", id, name });
		}
	};
	const startRename = (id: number, name: string, isFolder: boolean) =>
		phone
			? askName({
					title: isFolder ? "Rename folder" : "Rename playlist",
					initial: name,
					parse: nonBlankName,
					onName: (to) => onRenamed({ id }, to === name ? null : to),
				})
			: setRenaming(id);
	const create = (parentId: number, folder: boolean) => {
		const name = freeName(library.playlists, parentId, folder ? "New folder" : "New playlist");
		edit.mutate(
			{ kind: "create", parentId, name, folder },
			{
				onSuccess: ({ created }) => {
					if (created !== null) {
						startRename(created, name, folder);
						if (!folder) {
							onCreated?.(created);
						}
					}
				},
			},
		);
	};
	const actions: PlaylistActions = {
		editable: editable && !edit.isPending,
		library,
		create,
		rename: (p) => startRename(p.id, p.name, p.isFolder),
		move: (p, parentId) => edit.mutate({ kind: "move", id: p.id, parentId }),
		remove: setDeleting,
	};
	const question = deleting && (
		<DeleteConfirm
			playlist={deleting}
			library={library}
			busy={edit.isPending}
			onCancel={() => setDeleting(null)}
			onConfirm={() => {
				const { id } = deleting;
				setDeleting(null);
				onDeleted?.(within(library.playlists, id));
				edit.mutate({ kind: "delete", id });
			}}
		/>
	);
	return { edit, actions, renaming, onRenamed, question };
}

/**
 * A drive's rekordbox library: playlists on the left, their songs on the right. With `editable`,
 * playlists and folders can be created, renamed, moved and deleted, and songs taken out of a
 * playlist; right-click for everything, double-click a name to rename it.
 */
export function UsbBrowser({
	mount,
	library,
	editable,
	filter,
}: {
	mount: string;
	library: UsbLibrary;
	editable: boolean;
	/** Which of the drive's libraries is shown, in the bar over the columns. */
	filter?: ReactNode;
}) {
	const [view, setView] = useState<View>({ kind: "all" });
	const [query, setQuery] = useState("");
	const { edit, actions, renaming, onRenamed, question } = usePlaylistEdits({
		mount,
		library,
		editable,
		onCreated: (id) => setView({ kind: "playlist", id }),
		onDeleted: (gone) => {
			if (view.kind === "playlist" && gone.has(view.id)) {
				setView({ kind: "all" });
			}
		},
	});
	const byId = useMemo(() => new Map(library.tracks.map((t) => [t.id, t])), [library.tracks]);
	const playlist =
		view.kind === "playlist" ? library.playlists.find((p) => p.id === view.id) : undefined;
	const tracks = playlist ? playlist.trackIds.flatMap((id) => byId.get(id) ?? []) : library.tracks;

	const shownKey = playlist?.id ?? "all";
	const swap = useSwapMotion(shownKey);
	return (
		// Fills the well: the library row stays at the top, and the playlists and the songs below it
		// each scroll on their own.
		<div className="flex flex-col sm:min-h-0 sm:flex-1">
			{edit.isError && (
				<ErrorLine className={cn(PAGE_SIDES, "shrink-0 py-3")}>{String(edit.error)}</ErrorLine>
			)}
			<ListBar>
				<ListBar.Search value={query} onChange={setQuery} placeholder="Search the drive's songs" />
				{filter}
			</ListBar>
			<div className="flex sm:min-h-0 sm:flex-1">
				<div className="flex w-60 shrink-0 flex-col border-hairline border-r">
					<div className="flex shrink-0 items-center justify-between pt-3 pr-3 pb-1 pl-5">
						<span className="font-medium text-muted-foreground text-xs">Playlists</span>
						{editable && (
							<NewMenu disabled={edit.isPending} onCreate={(f) => actions.create(0, f)} />
						)}
					</div>
					<div className="min-h-0 flex-1 overflow-y-auto px-2 pb-6">
						<PlaylistNav
							library={library}
							view={view}
							onView={setView}
							renaming={renaming}
							onRenamed={onRenamed}
							actions={actions}
						/>
					</div>
				</div>
				<div className="min-w-0 flex-1 pb-6 sm:overflow-y-auto sm:overscroll-contain">
					<div key={shownKey} className={swap}>
						<SongsView
							mount={mount}
							songs={tracks}
							title={playlist?.name ?? "All songs"}
							isPlaylist={playlist !== undefined}
							query={query}
							onRemove={
								playlist && editable
									? (positions) =>
											edit.mutate({ kind: "removeTracks", playlistId: playlist.id, positions })
									: undefined
							}
						/>
					</div>
				</div>
			</div>
			{question}
		</div>
	);
}

interface NewMenuProps {
	disabled: boolean;
	onCreate: (folder: boolean) => void;
}

/** New playlist or folder at the top level, from a row of its own at the end of a phone's list. */
function NewRow({ disabled, onCreate }: NewMenuProps) {
	return (
		<button
			type="button"
			disabled={disabled}
			aria-haspopup="menu"
			onClick={() =>
				openPhoneMenu({
					kind: "entries",
					name: "New playlist or folder",
					head: <SheetHead title="New" />,
					entries: [
						{ label: "Playlist", icon: <ListPlus />, onSelect: () => onCreate(false) },
						{ label: "Folder", icon: <FolderPlus />, onSelect: () => onCreate(true) },
					],
				})
			}
			className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-primary text-sm outline-none focus-visible:bg-muted/50 active:bg-muted/50 disabled:opacity-40 [&_svg]:size-4"
		>
			<Plus />
			New playlist or folder
		</button>
	);
}

/** New playlist or folder at the top level, from the + by the column's heading. */
function NewMenu({ disabled, onCreate }: NewMenuProps) {
	const item =
		"flex cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-muted [&_svg]:size-4 [&_svg]:text-muted-foreground";
	return (
		<MenuRoot>
			<MenuTrigger
				disabled={disabled}
				aria-label="New playlist or folder"
				data-hint="New playlist or folder"
				className="grid size-5 place-items-center rounded text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-40 data-[open]:bg-foreground/[0.06] [&_svg]:size-3.5"
			>
				<Plus />
			</MenuTrigger>
			<MenuPopup sideOffset={4} align="end" className="card-surface w-44 p-1 outline-none">
				<MenuItem
					className={item}
					onSelect={() => {
						onCreate(false);
					}}
				>
					<ListPlus /> New playlist
				</MenuItem>
				<MenuItem
					className={item}
					onSelect={() => {
						onCreate(true);
					}}
				>
					<FolderPlus /> New folder
				</MenuItem>
			</MenuPopup>
		</MenuRoot>
	);
}

interface PlaylistActions {
	editable: boolean;
	library: UsbLibrary;
	create: (parentId: number, folder: boolean) => void;
	rename: (p: UsbPlaylist) => void;
	move: (p: UsbPlaylist, parentId: number) => void;
	remove: (p: UsbPlaylist) => void;
}

function menuFor(p: UsbPlaylist, a: PlaylistActions): MenuEntry[] {
	const targets = moveTargets(a.library.playlists, p.id);
	return [
		p.isFolder && {
			label: "New playlist inside",
			icon: <ListPlus />,
			disabled: !a.editable,
			onSelect: () => a.create(p.id, false),
		},
		p.isFolder && {
			label: "New folder inside",
			icon: <FolderPlus />,
			disabled: !a.editable,
			onSelect: () => a.create(p.id, true),
		},
		"separator",
		{ label: "Rename", icon: <PencilLine />, disabled: !a.editable, onSelect: () => a.rename(p) },
		{
			label: "Move to",
			icon: <FolderInput />,
			disabled: !a.editable || targets.length === 0,
			items: targets.map((t) => ({
				label: t.name,
				icon: t.id === 0 ? <ListMusic /> : <Folder />,
				onSelect: () => a.move(p, t.id),
			})),
		},
		"separator",
		{
			label: "Delete…",
			icon: <Trash2 />,
			destructive: true,
			disabled: !a.editable,
			onSelect: () => a.remove(p),
		},
	];
}

function PlaylistNav({
	library,
	view,
	onView,
	renaming,
	onRenamed,
	actions,
}: {
	library: UsbLibrary;
	view: View;
	onView: (v: View) => void;
	renaming: number | null;
	onRenamed: (p: UsbPlaylist, name: string | null) => void;
	actions: PlaylistActions;
}) {
	const tree = useMemo(() => playlistTree(library.playlists), [library.playlists]);
	return (
		<nav aria-label="Playlists on the drive" className="space-y-0.5 text-sm">
			<NavRow
				active={view.kind === "all"}
				onClick={() => onView({ kind: "all" })}
				icon={<Music />}
				label="All songs"
				count={library.tracks.length}
				depth={0}
			/>
			{tree.map(({ playlist: p, depth }) => (
				<NavEntry
					key={p.id}
					playlist={p}
					depth={depth}
					active={view.kind === "playlist" && view.id === p.id}
					renaming={renaming === p.id}
					onView={onView}
					onRenamed={onRenamed}
					actions={actions}
				/>
			))}
			{tree.length === 0 && <EmptyLine>No playlists yet</EmptyLine>}
		</nav>
	);
}

function NavEntry({
	playlist: p,
	depth,
	active,
	renaming,
	onView,
	onRenamed,
	actions,
}: {
	playlist: UsbPlaylist;
	depth: number;
	active: boolean;
	renaming: boolean;
	onView: (v: View) => void;
	onRenamed: (p: UsbPlaylist, name: string | null) => void;
	actions: PlaylistActions;
}) {
	const icon = p.isFolder ? <Folder /> : <ListMusic />;
	return (
		<RowMenu label={p.name} items={menuFor(p, actions)}>
			{renaming ? (
				<div
					className="flex items-center gap-2 py-0.5 pr-1"
					style={{ paddingLeft: `${0.75 + depth * 1}rem` }}
				>
					<span className="shrink-0 text-muted-foreground [&_svg]:size-4">{icon}</span>
					<InlineInput
						initial={p.name}
						label={`Rename ${p.name}`}
						parse={nonBlank}
						onCancel={() => onRenamed(p, null)}
						onCommit={(name) => onRenamed(p, name)}
					/>
				</div>
			) : (
				<NavRow
					active={active}
					onClick={p.isFolder ? undefined : () => onView({ kind: "playlist", id: p.id })}
					onDoubleClick={actions.editable ? () => actions.rename(p) : undefined}
					icon={icon}
					label={p.name}
					count={p.isFolder ? undefined : p.trackIds.length}
					depth={depth}
				/>
			)}
		</RowMenu>
	);
}

function NavRow({
	active,
	onClick,
	onDoubleClick,
	icon,
	label,
	count,
	depth,
}: {
	active: boolean;
	/** Without it the row is a folder heading. */
	onClick?: (() => void) | undefined;
	onDoubleClick?: (() => void) | undefined;
	icon: ReactNode;
	label: string;
	count?: number | undefined;
	depth: number;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			onDoubleClick={onDoubleClick}
			aria-current={active ? "true" : undefined}
			// The app sidebar's rows: quiet until hovered, the open one on a raised chip.
			className={cn(
				"flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-muted-foreground text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60",
				onClick ? "hover:bg-foreground/[0.04] hover:text-foreground" : "cursor-default",
				active &&
					"bg-foreground/[0.07] font-medium text-foreground shadow-[inset_0_0_0_1px_oklch(1_0_0/5%)] hover:bg-foreground/[0.07]",
			)}
			style={{ paddingLeft: `${0.75 + depth * 1}rem` }}
		>
			<span className="shrink-0 [&_svg]:size-4">{icon}</span>
			<span className="min-w-0 flex-1 truncate">{label}</span>
			{count !== undefined && <span className="shrink-0 text-xs tabular-nums">{count}</span>}
		</button>
	);
}

function DeleteConfirm({
	playlist,
	library,
	busy,
	onCancel,
	onConfirm,
}: {
	playlist: UsbPlaylist;
	library: UsbLibrary;
	busy: boolean;
	onCancel: () => void;
	onConfirm: () => void;
}) {
	const inside = within(library.playlists, playlist.id).size - 1;
	const what = playlist.isFolder ? "folder" : "playlist";
	return (
		<ConfirmDialog
			title={`Delete ${what} “${playlist.name}” from the drive?`}
			confirmLabel={`Delete ${what}`}
			destructive
			busy={busy}
			onCancel={onCancel}
			onConfirm={onConfirm}
		>
			{inside > 0 &&
				`${plural(inside, "playlist or folder", "playlists and folders")} inside go too. `}
			The songs stay on the drive.
		</ConfirmDialog>
	);
}

/** Whether a song has the text searched for (`needle`, folded) in its title, artist or album. */
const matches = (t: Track, needle: string): boolean =>
	[t.title, t.artist, t.album].some((f) => foldText(f).includes(needle));

/**
 * The drive's songs as the app's song list takes them, those `query` finds (`shown`), and how many
 * those are and how long they play.
 */
function useDriveSongs(mount: string, songs: readonly UsbTrack[], query: string) {
	const library = useTracks();
	const all = useMemo(
		() => usbAsTracks(songs, mount, library.data ?? []),
		[songs, mount, library.data],
	);
	const needle = foldText(query.trim());
	const shown = useMemo(
		() => (needle === "" ? all : all.filter((t) => matches(t, needle))),
		[all, needle],
	);
	const seconds = shown.reduce((n, t) => n + (t.durationMs ?? 0), 0) / 1000;
	const figures = (
		<>
			<span>{plural(shown.length, "song", "songs")}</span>
			{seconds >= 1 && <span>{duration(seconds)}</span>}
		</>
	);
	return { all, shown, figures };
}

/**
 * A playlist (or every song) on the drive, laid out like a library playlist: cover, title,
 * figures and Play, then the same song list. Songs play straight off the drive.
 */
function SongsView({
	mount,
	songs,
	title,
	isPlaylist,
	query,
	onRemove,
}: {
	mount: string;
	songs: readonly UsbTrack[];
	title: string;
	isPlaylist: boolean;
	query: string;
	onRemove?: RemoveSongs | undefined;
}) {
	const { all, shown, figures } = useDriveSongs(mount, songs, query);
	return (
		<div className="min-w-0">
			<div className={cn(PAGE_SIDES, "pt-5 pb-3")}>
				<PanelHeader
					plain
					kind={
						<>
							{isPlaylist ? <ListMusic /> : <Music />}{" "}
							{isPlaylist ? "Playlist on the drive" : "On the drive"}
						</>
					}
					title={title}
					meta={figures}
					art={
						<Cover
							tracks={all.filter((t) => t.id > 0)}
							fallback={
								isPlaylist ? <ListMusic className="size-8" /> : <Music className="size-8" />
							}
							className="size-24"
						/>
					}
					tracks={shown}
				/>
			</div>
			<DriveSongs all={all} query={query} onRemove={onRemove} />
		</div>
	);
}

/** Takes entries out of the shown playlist, by their 0-based place in it. */
type RemoveSongs = (positions: number[]) => void;

function DriveSongs({
	all,
	query,
	onRemove,
}: {
	all: readonly Track[];
	query: string;
	onRemove?: RemoveSongs | undefined;
}) {
	// Rows keep their place in the playlist, which removal goes by, even while filtered. Their keys
	// go by the song: by place, removing one would take the last row away.
	const rows = useMemo(() => {
		const keys = occurrenceKeys(all.map((track) => track.id));
		return all.map((track, slot) => ({ track, slot, key: keys[slot] ?? String(slot) }));
	}, [all]);
	const q = foldText(query.trim());
	const shown = q === "" ? rows : rows.filter((r) => matches(r.track, q));
	const slotOf = (i: number) => shown[i]?.slot ?? -1;
	// A drive's songs are not the library's: nothing chooses, drags, paints, opens or edits them,
	// and their menu holds only what the drive's playlist offers.
	return (
		<SongList
			songs={shown.map((r) => r.track)}
			keyOf={(_, i) => shown[i]?.key ?? ""}
			empty={
				<EmptyState
					kind={all.length === 0 ? "empty" : "search"}
					title={all.length === 0 ? "No songs" : "No songs match"}
				/>
			}
		>
			{onRemove && (
				<SongList.Remove
					from="playlist"
					icon={<ListX />}
					onRemove={(_, at) => onRemove(at.map(slotOf))}
					ask={([song]) => ({
						title: `Remove “${song?.title ?? ""}” from this playlist?`,
						lines: ["The song stays on the drive."],
						confirmLabel: "Remove from playlist",
						destructive: true,
					})}
					button={(song, i) => (
						<Button
							size="icon-xs"
							variant="ghost"
							aria-label={`Remove ${song.title} from the playlist`}
							data-hint="Remove from playlist"
							className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
							onClick={(e) => {
								e.stopPropagation();
								onRemove([slotOf(i)]);
							}}
						>
							<X />
						</Button>
					)}
				/>
			)}
			<SongList.Pages />
			<SongList.Rows />
		</SongList>
	);
}

/** What the address of a phone's page of a drive's songs says: every song, or a playlist's. */
export type DrivePlaylist = "all" | number;

/**
 * The drive's playlists on a phone: a row each, opening its songs as a page of their own. Held, a
 * row has what can be done to it.
 */
export function PhoneDrivePlaylists({
	mount,
	library,
	format,
	editable,
}: {
	mount: string;
	library: UsbLibrary;
	format: UsbLibraryFormat | undefined;
	editable: boolean;
}) {
	const { edit, actions, question } = usePlaylistEdits({ mount, library, editable });
	const tree = useMemo(() => playlistTree(library.playlists), [library.playlists]);
	const moveRows = useListMotion();
	const songsOf = (playlist: DrivePlaylist) =>
		({ to: "/usb", search: { mount, playlist, format } }) as const;
	return (
		<>
			<Group>
				<PhoneLink
					{...songsOf("all")}
					icon={<Music />}
					label="All songs"
					trailing={library.tracks.length.toLocaleString()}
					tone="cut"
				/>
			</Group>
			<Group title="Playlists">
				<div ref={moveRows} {...LIST_GROUP} className="divide-y divide-hairline">
					{tree.map(({ playlist: p, depth }) => (
						<RowMenu key={p.id} label={p.name} items={menuFor(p, actions)}>
							<div style={{ paddingLeft: `${depth * 1.25}rem` }}>
								{p.isFolder ? (
									<div className="flex min-h-12 items-center gap-3 px-4 text-sm [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
										<Folder />
										<span className="min-w-0 truncate font-medium">{p.name}</span>
									</div>
								) : (
									<PhoneLink
										{...songsOf(p.id)}
										icon={<ListMusic />}
										label={p.name}
										trailing={p.trackIds.length.toLocaleString()}
									/>
								)}
							</div>
						</RowMenu>
					))}
				</div>
				{tree.length === 0 && <EmptyLine>No playlists yet</EmptyLine>}
				{editable && (
					<NewRow disabled={edit.isPending} onCreate={(folder) => actions.create(0, folder)} />
				)}
			</Group>
			{question}
		</>
	);
}

/** A playlist (or every song) on the drive as a page of its own, on a phone. */
export function PhoneDriveSongs({
	mount,
	library,
	playlist: shown,
	editable,
}: {
	mount: string;
	library: UsbLibrary;
	playlist: DrivePlaylist;
	editable: boolean;
}) {
	const { history } = useRouter();
	const phone = usePhoneLayout();
	const [query, setQuery] = useState("");
	const { edit, actions, onRenamed, question } = usePlaylistEdits({
		mount,
		library,
		editable,
		onDeleted: () => history.back(),
	});
	const playlist = library.playlists.find((p) => p.id === shown);
	const byId = useMemo(() => new Map(library.tracks.map((t) => [t.id, t])), [library.tracks]);
	const songs = useMemo(
		() => playlist?.trackIds.flatMap((id) => byId.get(id) ?? []) ?? library.tracks,
		[playlist, byId, library.tracks],
	);
	const { all, shown: listed, figures } = useDriveSongs(mount, songs, query);
	if (shown !== "all" && playlist === undefined) {
		return (
			<Page title="Playlist" record="gear">
				<EmptyState kind="gone" title="This playlist is no longer on the drive" />
			</Page>
		);
	}
	return (
		<Screen
			header={
				playlist && editable ? (
					<CollectionHeader
						what="playlist"
						title={playlist.name}
						meta={figures}
						tracks={listed}
						onRename={(name) => onRenamed(playlist, name)}
						onDelete={() => actions.remove(playlist)}
					/>
				) : (
					<PageHeader
						title={playlist?.name ?? "All songs"}
						meta={figures}
						record="gear"
						action={{ play: listed }}
					/>
				)
			}
		>
			{(all.length > 1 || query !== "") && (
				<ListBar>
					<ListBar.Search value={query} onChange={setQuery} placeholder="Search these songs" />
				</ListBar>
			)}
			{!phone && edit.isError && (
				<ErrorLine className={cn(PAGE_SIDES, "py-3")}>{String(edit.error)}</ErrorLine>
			)}
			<DriveSongs
				all={all}
				query={query}
				onRemove={
					playlist && editable
						? (positions) =>
								edit.mutate({ kind: "removeTracks", playlistId: playlist.id, positions })
						: undefined
				}
			/>
			{question}
		</Screen>
	);
}

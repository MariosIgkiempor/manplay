import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import { useJellyfinMenu } from "#/components/jellyfin-menu.tsx";
import {
	HeaderSongSort,
	LibrarySongs,
	useChooseSongsEntry,
	useSongSort,
} from "#/components/library-songs.tsx";
import { Loaded, SongsPlaceholder } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { CollectionHeader } from "#/components/page-header.tsx";
import { usePhoneSmartMenu } from "#/components/phone/phone-playlists.tsx";
import { PhoneRules } from "#/components/phone/phone-rules.tsx";
import { Group, Screen } from "#/components/screen.tsx";
import { usePageSharing } from "#/components/sharing-control.tsx";
import { SmartName, SmartNaming, useLiveName } from "#/components/smart-naming.tsx";
import { SmartRulesEditor } from "#/components/smart-playlists.tsx";
import { SongList } from "#/components/song-list.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { useLeavePage } from "#/context/phone-nav.ts";
import { useSayFailed } from "#/context/undo-context.ts";
import { deleteSmartPlaylist, type SmartListing, saveSmartPlaylist } from "#/lib/api.ts";
import { exportNameOf } from "#/lib/export-name.ts";
import { duration } from "#/lib/format.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useSetExportName, useTracks } from "#/lib/queries.ts";
import { namingIcons } from "#/lib/smart-name.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { SMART_KEY, useNameTemplates, useSmartPreview } from "#/lib/use-smart.ts";
import { shareableSmart } from "#/lib/use-smart-playlist-menu.tsx";
import { cn } from "#/lib/utils.ts";

/** A smart playlist: its rules, and the songs they pick from the library right now. */
export function SmartPlaylistView({ playlist }: { playlist: SmartListing }) {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const leavePage = useLeavePage();
	const phone = usePhoneLayout();
	const tracks = useTracks();
	const preview = useSmartPreview(playlist.rules);
	const songs = useMemo(() => {
		const byId = new Map((tracks.data ?? []).map((t) => [t.id, t]));
		return (preview.data?.trackIds ?? []).flatMap((tid) => byId.get(tid) ?? []);
	}, [tracks.data, preview.data]);
	const seconds = (preview.data?.durationMs ?? 0) / 1000;
	const [confirming, setConfirming] = useState(false);
	const jellyfinMenu = useJellyfinMenu({ kind: "smart", id: playlist.id });
	const exportName = useSetExportName("smart_playlist", playlist.id);
	// The rules being edited, which the name follows before they are saved.
	const [editedRules, setEditedRules] = useState(playlist.rules);
	const templates = useNameTemplates().data ?? [];
	const liveName = useLiveName(playlist, editedRules, templates);

	const sayFailed = useSayFailed();
	const rename = useMutation({
		mutationFn: (name: string) =>
			saveSmartPlaylist({ ...playlist, name, naming: { kind: "byHand" } }),
		onError: sayFailed("Could not rename the smart playlist"),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: SMART_KEY }),
	});
	const destroy = useMutation({
		mutationFn: () => deleteSmartPlaylist(playlist.id),
		onError: sayFailed("Could not delete the smart playlist"),
		// The page leaves first, so what scrolls away is the playlist, not "This smart playlist is gone".
		onSuccess: async () => {
			await leavePage(() => navigate({ to: "/" }));
			await queryClient.invalidateQueries({ queryKey: SMART_KEY });
		},
	});

	const sort = useSongSort(songs);
	const sharing = usePageSharing(shareableSmart(playlist));
	const phoneMenu = usePhoneSmartMenu();
	const chooseSongs = useChooseSongsEntry(songs.length);
	// Adding or removing a rule slides the rules after it, and the songs under them, into place.
	const moveRules = useListMotion();
	return (
		<Screen
			header={
				<CollectionHeader
					what="smart playlist"
					sort={<HeaderSongSort songs={songs.length} sort={sort} />}
					title={liveName.text}
					display={
						<SmartNaming playlist={playlist} rules={editedRules}>
							<SmartName parts={liveName.parts} icons={namingIcons(playlist.naming)} />
						</SmartNaming>
					}
					renameFrom={playlist.name}
					meta={
						tracks.data &&
						preview.data && (
							<>
								<span>
									{songs.length} {songs.length === 1 ? "song" : "songs"}
								</span>
								{seconds >= 1 && <span>{duration(seconds)}</span>}
								{sharing.mark}
							</>
						)
					}
					tracks={sort.sorted}
					onRename={(name) => name.trim() && rename.mutate(name.trim())}
					onDelete={() => setConfirming(true)}
					menuExtra={jellyfinMenu}
					choose={chooseSongs}
					phoneMenu={[...jellyfinMenu, "separator", ...phoneMenu.entries(playlist)]}
					exportName={exportNameOf("smart_playlist", playlist, playlist.name, exportName.mutate)}
					sharing={sharing.control}
				/>
			}
		>
			<div ref={moveRules}>
				{[rename, destroy, exportName].map(
					(m) =>
						m.isError &&
						!phone && (
							<ErrorLine key={m.submittedAt} className={cn(PAGE_SIDES, "py-3")}>
								{String(m.error)}
							</ErrorLine>
						),
				)}
				{phone ? (
					<PhoneRules playlist={playlist} />
				) : (
					<Group title="Rules">
						<div className={cn(PAGE_SIDES, "py-4")}>
							<SmartRulesEditor playlist={playlist} onRulesChange={setEditedRules} />
						</div>
					</Group>
				)}
				<section aria-label="Songs">
					<Loaded queries={[tracks, preview]} what="its songs" placeholder={<SongsPlaceholder />}>
						{() =>
							songs.length === 0 ? (
								<EmptyState kind="search" title="No song matches the rules" />
							) : (
								<LibrarySongs songs={sort.sorted}>
									<SongList.Rows />
								</LibrarySongs>
							)
						}
					</Loaded>
				</section>
			</div>
			{phone && phoneMenu.dialogs}
			{confirming && (
				<ConfirmDialog
					title={`Delete smart playlist “${playlist.name}”?`}
					confirmLabel="Delete smart playlist"
					destructive
					busy={destroy.isPending}
					onCancel={() => setConfirming(false)}
					onConfirm={() => {
						setConfirming(false);
						destroy.mutate();
					}}
				>
					<Facts label="Its rules go. The songs stay in your library, and drives keep it until their next export.">
						<Fact tone="lost">Rules</Fact>
						<Fact tone="kept">Songs</Fact>
						<Fact tone="kept">On drives until next export</Fact>
					</Facts>
				</ConfirmDialog>
			)}
		</Screen>
	);
}

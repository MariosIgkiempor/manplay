import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useMemo, useState } from "react";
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
import { PhoneRules } from "#/components/phone/phone-rules.tsx";
import { PhoneSubtagLists, usePhoneSmartMenu } from "#/components/phone/phone-smart.tsx";
import { Group, Screen } from "#/components/screen.tsx";
import { usePageSharing } from "#/components/sharing-control.tsx";
import { SmartName, SmartNaming, useLiveName } from "#/components/smart-naming.tsx";
import { SmartRulesEditor } from "#/components/smart-playlists.tsx";
import { SongList } from "#/components/song-list.tsx";
import { SubtagsChoice } from "#/components/subtags-toggle.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { useLeavePage } from "#/context/phone-nav.ts";
import { useSayFailed } from "#/context/undo-context.ts";
import {
	type ComputedKey,
	deleteSmartPlaylist,
	type SmartComputedNode,
	type SmartListing,
	type SmartRules,
	saveSmartPlaylist,
} from "#/lib/api.ts";
import { exportNameOf } from "#/lib/export-name.ts";
import { duration } from "#/lib/format.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useSetExportName, useTracks } from "#/lib/queries.ts";
import { computedNameParts, nameText, namingIcons } from "#/lib/smart-name.ts";
import type { SmartTagNode } from "#/lib/smart-rows.ts";
import { sameRules } from "#/lib/smart-rules.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { useSavedDraft } from "#/lib/use-saved-draft.ts";
import { refreshSmart, useNameTemplates, useSmartPreview } from "#/lib/use-smart.ts";
import { shareableSmart, useSaveAsEntry } from "#/lib/use-smart-playlist-menu.tsx";
import { cn } from "#/lib/utils.ts";

/** The songs `rules` pick from the library right now, as a page of them shows them. */
function usePickedSongs(rules: SmartRules) {
	const tracks = useTracks();
	const preview = useSmartPreview(rules);
	const songs = useMemo(() => {
		const byId = new Map((tracks.data ?? []).map((t) => [t.id, t]));
		return (preview.data?.trackIds ?? []).flatMap((tid) => byId.get(tid) ?? []);
	}, [tracks.data, preview.data]);
	const sort = useSongSort(songs);
	const seconds = (preview.data?.durationMs ?? 0) / 1000;
	return {
		queries: [tracks, preview] as const,
		sort,
		sortMenu: (
			<HeaderSongSort songs={preview.data && tracks.data ? songs.length : null} sort={sort} />
		),
		choose: useChooseSongsEntry(songs.length),
		/** How many there are and how long they last, once they are read. */
		figures: tracks.data && preview.data && (
			<>
				<span>
					{songs.length} {songs.length === 1 ? "song" : "songs"}
				</span>
				{seconds >= 1 && <span>{duration(seconds)}</span>}
			</>
		),
	};
}

function PickedSongs({ picked }: { picked: ReturnType<typeof usePickedSongs> }) {
	const { sorted } = picked.sort;
	return (
		<section aria-label="Songs">
			<Loaded queries={picked.queries} what="its songs" placeholder={<SongsPlaceholder />}>
				{() =>
					sorted.length === 0 ? (
						<EmptyState kind="search" title="No song matches the rules" />
					) : (
						<LibrarySongs songs={sorted}>
							<SongList.Rows />
						</LibrarySongs>
					)
				}
			</Loaded>
		</section>
	);
}

/**
 * A playlist a "Group by" folder works out: the songs its tags pick right now. The tags make it, so
 * there is nothing to edit; it can be saved as a smart playlist of one's own.
 */
export function ComputedPlaylistView({
	playlist: { key, rules },
	badge,
	children,
}: {
	playlist: Pick<SmartComputedNode, "key" | "rules">;
	/** As `CollectionHeader` has them. */
	badge?: ReactNode;
	children?: ReactNode;
}) {
	const picked = usePickedSongs(rules);
	const jellyfinMenu = useJellyfinMenu({ kind: "computed", key });
	const saveAsEntry = useSaveAsEntry();
	const phoneMenu = usePhoneSmartMenu();
	const name = computedNameParts(rules);
	return (
		<Screen
			header={
				<CollectionHeader
					what="smart playlist"
					sort={picked.sortMenu}
					title={nameText(name)}
					display={<SmartName parts={name} icons />}
					meta={picked.figures}
					tracks={picked.sort.sorted}
					menuExtra={[saveAsEntry(rules), "separator", ...jellyfinMenu]}
					choose={picked.choose}
					phoneMenu={[...jellyfinMenu, "separator", ...phoneMenu.computedEntries(rules)]}
					badge={badge}
				>
					{children}
				</CollectionHeader>
			}
		>
			<PickedSongs picked={picked} />
		</Screen>
	);
}

/**
 * The page of a tag with subtags in a "Group by" folder: the one of its two playlists that `open`
 * names, and the way to the other. A phone, which has no sidebar beside it, lists the subtags too.
 */
export function TagPlaylistView({
	tag: { playlists, children },
	open,
}: {
	tag: SmartTagNode;
	open: ComputedKey;
}) {
	const navigate = useNavigate();
	const phone = usePhoneLayout();
	const reach = playlists.tagOnly.key === open ? "tagOnly" : "withSubtags";
	return (
		<ComputedPlaylistView
			playlist={playlists[reach]}
			badge={
				<SubtagsChoice
					reach={reach}
					onChange={(next) =>
						void navigate({
							to: "/smart/computed/$key",
							params: { key: playlists[next].key },
							replace: true,
						})
					}
				/>
			}
		>
			{phone && <PhoneSubtagLists nodes={children} />}
		</ComputedPlaylistView>
	);
}

/** A smart playlist: its rules, and the songs they pick from the library right now. */
export function SmartPlaylistView({ playlist }: { playlist: SmartListing }) {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const leavePage = useLeavePage();
	const phone = usePhoneLayout();
	const picked = usePickedSongs(playlist.rules);
	const [confirming, setConfirming] = useState(false);
	const jellyfinMenu = useJellyfinMenu({ kind: "smart", id: playlist.id });
	const exportName = useSetExportName("smart_playlist", playlist.id);
	// The rules being edited, which the name follows before they are saved.
	const [editedRules, setEditedRules] = useSavedDraft(playlist.rules, sameRules);
	const templates = useNameTemplates().data ?? [];
	const liveName = useLiveName(playlist, editedRules, templates);

	const sayFailed = useSayFailed();
	const rename = useMutation({
		mutationFn: (name: string) =>
			saveSmartPlaylist({ ...playlist, name, naming: { kind: "byHand" } }),
		onError: sayFailed("Could not rename the smart playlist"),
		onSuccess: () => refreshSmart(queryClient),
	});
	const destroy = useMutation({
		mutationFn: () => deleteSmartPlaylist(playlist.id),
		onError: sayFailed("Could not delete the smart playlist"),
		// The page leaves first, so what scrolls away is the playlist, not "This smart playlist is gone".
		onSuccess: async () => {
			await leavePage(() => navigate({ to: "/" }));
			await refreshSmart(queryClient);
		},
	});

	const sharing = usePageSharing(shareableSmart(playlist));
	const phoneMenu = usePhoneSmartMenu();
	// Adding or removing a rule slides the rules after it, and the songs under them, into place.
	const moveRules = useListMotion();
	return (
		<Screen
			header={
				<CollectionHeader
					what="smart playlist"
					sort={picked.sortMenu}
					title={liveName.text}
					display={
						<SmartNaming playlist={playlist} rules={editedRules}>
							<SmartName parts={liveName.parts} icons={namingIcons(playlist.naming)} />
						</SmartNaming>
					}
					renameFrom={playlist.name}
					meta={
						picked.figures && (
							<>
								{picked.figures}
								{sharing.mark}
							</>
						)
					}
					tracks={picked.sort.sorted}
					onRename={(name) => name.trim() && rename.mutate(name.trim())}
					onDelete={() => setConfirming(true)}
					menuExtra={jellyfinMenu}
					choose={picked.choose}
					phoneMenu={[...jellyfinMenu, "separator", ...phoneMenu.entries(playlist)]}
					exportName={exportNameOf("smart_playlist", playlist, playlist.name, exportName.mutate)}
					badge={sharing.control}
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
				<PickedSongs picked={picked} />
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

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useMemo, useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import { useJellyfinMenu } from "#/components/jellyfin-menu.tsx";
import {
	LibrarySongs,
	SongsBar,
	useChooseSongsEntry,
	useListedSongs,
} from "#/components/library-songs.tsx";
import { Loaded, SongsPlaceholder } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { CollectionHeader, FiguresPending } from "#/components/page-header.tsx";
import { PhoneRules } from "#/components/phone/phone-rules.tsx";
import { PhoneSubtagLists, usePhoneSmartMenu } from "#/components/phone/phone-smart.tsx";
import { Group, Screen } from "#/components/screen.tsx";
import { usePageSharing } from "#/components/sharing-control.tsx";
import { SmartName, SmartNaming, useLiveName } from "#/components/smart-naming.tsx";
import { SmartRulesEditor } from "#/components/smart-playlists.tsx";
import { SongList } from "#/components/song-list.tsx";
import { SubtagsSwitch } from "#/components/subtags-toggle.tsx";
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

/** The songs `rules` pick from the library right now, as the page of the playlist `of` shows them. */
function usePickedSongs(of: string, rules: SmartRules) {
	const tracks = useTracks();
	const preview = useSmartPreview(rules);
	const songs = useMemo(() => {
		const byId = new Map((tracks.data ?? []).map((t) => [t.id, t]));
		return (preview.data?.trackIds ?? []).flatMap((tid) => byId.get(tid) ?? []);
	}, [tracks.data, preview.data]);
	const read = tracks.data !== undefined && preview.data !== undefined;
	const listed = useListedSongs({ of, songs: read ? songs : undefined });
	const seconds = listed.shown.reduce((n, t) => n + (t.durationMs ?? 0), 0) / 1000;
	return {
		queries: [tracks, preview] as const,
		listed,
		choose: useChooseSongsEntry(songs.length),
		/** How many are shown and how long they last, once they are read. */
		figures: read ? (
			<>
				<span>
					{listed.shown.length} {listed.shown.length === 1 ? "song" : "songs"}
				</span>
				{seconds >= 1 && <span>{duration(seconds)}</span>}
			</>
		) : (
			!(tracks.isError || preview.isError) && <FiguresPending />
		),
		read,
	};
}

function PickedSongs({
	picked,
	children,
}: {
	picked: ReturnType<typeof usePickedSongs>;
	/** What else narrows them, in their bar. */
	children?: ReactNode;
}) {
	const { shown, noMatch } = picked.listed;
	return (
		<section aria-label="Songs">
			<SongsBar list={picked.listed}>{children}</SongsBar>
			<Loaded queries={picked.queries} what="its songs" placeholder={<SongsPlaceholder />}>
				{() => (
					<LibrarySongs
						songs={shown}
						empty={noMatch || <EmptyState kind="search" title="No song matches the rules" />}
					>
						<SongList.Rows />
					</LibrarySongs>
				)}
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
	of = key,
	reach,
	children,
}: {
	playlist: Pick<SmartComputedNode, "key" | "rules">;
	/** What its search is typed for: a tag's two playlists share it. */
	of?: string;
	/** Which of a tag's two playlists it is, to change in the songs' bar. */
	reach?: ReactNode;
	/** Over the songs' bar, e.g. the tag's subtags. */
	children?: ReactNode;
}) {
	const picked = usePickedSongs(of, rules);
	const jellyfinMenu = useJellyfinMenu({ kind: "computed", key });
	const saveAsEntry = useSaveAsEntry();
	const phoneMenu = usePhoneSmartMenu();
	const name = computedNameParts(rules);
	return (
		<Screen
			header={
				<CollectionHeader
					what="smart playlist"
					title={nameText(name)}
					display={<SmartName parts={name} icons />}
					meta={picked.figures}
					tracks={picked.listed.shown}
					menuExtra={[saveAsEntry(rules), "separator", ...jellyfinMenu]}
					choose={picked.choose}
					phoneMenu={[...jellyfinMenu, "separator", ...phoneMenu.computedEntries(rules)]}
				/>
			}
		>
			{children}
			<PickedSongs picked={picked}>{reach}</PickedSongs>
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
			of={playlists.withSubtags.key}
			reach={
				<SubtagsSwitch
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
			{phone && (
				<div className="px-4 pt-3 pb-1">
					<PhoneSubtagLists nodes={children} />
				</div>
			)}
		</ComputedPlaylistView>
	);
}

/** A smart playlist: its rules, and the songs they pick from the library right now. */
export function SmartPlaylistView({ playlist }: { playlist: SmartListing }) {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const leavePage = useLeavePage();
	const phone = usePhoneLayout();
	const picked = usePickedSongs(`smart:${playlist.id}`, playlist.rules);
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
								{picked.read && sharing.mark}
							</>
						)
					}
					tracks={picked.listed.shown}
					onRename={(name) => name.trim() && rename.mutate(name.trim())}
					onDelete={() => setConfirming(true)}
					menuExtra={[sharing.entry, ...jellyfinMenu]}
					choose={picked.choose}
					phoneMenu={[...jellyfinMenu, "separator", ...phoneMenu.entries(playlist)]}
					exportName={exportNameOf("smart_playlist", playlist, playlist.name, exportName.mutate)}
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
			{phone ? phoneMenu.dialogs : sharing.dialogs}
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

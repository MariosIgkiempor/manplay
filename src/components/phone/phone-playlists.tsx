import { useQuery } from "@tanstack/react-query";
import { CircleArrowDown, ListMusic, Plus, Sparkles } from "lucide-react";
import { useMemo } from "react";
import { ScopeMark } from "#/components/item-sharing.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import type { MenuEntry } from "#/components/menu.tsx";
import { EmptyState, Page } from "#/components/page.tsx";
import { Cover } from "#/components/page-header.tsx";
import { SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { RoundButton } from "#/components/phone/phone-buttons.tsx";
import { HiddenRow, PhoneListRow, PhoneListSection } from "#/components/phone/phone-list.tsx";
import { Button } from "#/components/ui/button.tsx";
import { type Playlist, playlistTracks, type SmartListing } from "#/lib/api.ts";
import { duration } from "#/lib/format.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import { askName, nonBlankName } from "#/lib/phone-name.ts";
import { useTracks } from "#/lib/queries.ts";
import { describeRules } from "#/lib/smart-rules.ts";
import { shareablePlaylist, usePlaylistMenu } from "#/lib/use-playlist-menu.tsx";
import { useCreateSmartPlaylist, useSmartPreview } from "#/lib/use-smart.ts";
import { shareableSmart, useSmartPlaylistMenu } from "#/lib/use-smart-playlist-menu.tsx";

const ART = "size-12 rounded-md shadow-none";

function PlaylistRow({ playlist, entries }: { playlist: Playlist; entries: readonly MenuEntry[] }) {
	const songs = useQuery({
		queryKey: ["playlist-tracks", playlist.id],
		queryFn: () => playlistTracks(playlist.id),
	}).data;
	const seconds = (songs ?? []).reduce((sum, t) => sum + (t.durationMs ?? 0), 0) / 1000;
	return (
		<PhoneListRow
			link={{ to: "/playlists/$id", params: { id: String(playlist.id) } }}
			art={<Cover tracks={songs ?? []} fallback={<ListMusic />} className={ART} />}
			name={playlist.name}
			mark={
				<>
					<ScopeMark scope={playlist.scope ?? "shared"} held={playlist.held ?? false} />
					{playlist.kept && (
						<span role="img" aria-label="Kept on this phone" className="shrink-0 text-success">
							<CircleArrowDown aria-hidden="true" className="size-3.5" />
						</span>
					)}
				</>
			}
			facts={playlist.trackCount === 0 ? "No songs yet" : songs && duration(seconds)}
			count={playlist.trackCount === 0 ? undefined : playlist.trackCount}
			entries={entries}
		/>
	);
}

function SmartRow({
	playlist,
	entries,
}: {
	playlist: SmartListing;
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
			art={<Cover tracks={songs} fallback={<Sparkles />} className={ART} />}
			name={playlist.name}
			mark={<ScopeMark scope={playlist.scope ?? "shared"} held={playlist.held ?? false} />}
			facts={describeRules(playlist.rules)}
			count={picked?.trackIds.length}
			entries={entries}
		/>
	);
}

/** What a phone does with a playlist wherever it shows one, the Playlists tab and its own page. */
export function usePhonePlaylistMenu() {
	const menu = usePlaylistMenu({
		onRename: (p) =>
			askName({
				title: "Rename playlist",
				initial: p.name,
				parse: nonBlankName,
				onName: (name) => menu.rename(p, name),
			}),
	});
	return menu;
}

/** The same for a smart playlist. */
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

/** The phone's Playlists tab: every playlist, then every smart one. */
export function PhonePlaylists() {
	const playlists = usePhonePlaylistMenu();
	const smart = usePhoneSmartMenu();
	const createSmart = useCreateSmartPlaylist();
	const nameNew = () =>
		askName({
			title: "New playlist",
			scoped: true,
			parse: nonBlankName,
			onName: playlists.create,
		});
	const nameNewSmart = () =>
		askName({
			title: "New smart playlist",
			parse: nonBlankName,
			onName: (name) => createSmart.mutateAsync(name),
		});
	const list = useListMotion();
	return (
		<Page
			title="Playlists"
			actions={
				<RoundButton
					label="New playlist"
					onPress={() =>
						openPhoneMenu({
							kind: "entries",
							name: "New playlist",
							head: <SheetHead title="New" />,
							entries: [
								{ label: "Playlist", icon: <ListMusic />, onSelect: nameNew },
								{ label: "Smart playlist", icon: <Sparkles />, onSelect: nameNewSmart },
							],
						})
					}
				>
					<Plus />
				</RoundButton>
			}
		>
			<Loaded
				queries={[playlists.playlists, smart.list]}
				what="your playlists"
				placeholder={<ListPlaceholder rows={6} />}
			>
				{(all, allSmart) => {
					const shown = all.filter((p) => !p.hidden);
					const shownSmart = allSmart.filter((p) => !p.hidden);
					return (
						<div ref={list}>
							{shown.length === 0 && shownSmart.length === 0 && (
								<EmptyState
									icon={<ListMusic />}
									title="No playlists yet"
									action={<Button onClick={nameNew}>New playlist</Button>}
								>
									Make one, then hold a song in the Library to add it.
								</EmptyState>
							)}
							{shown.length > 0 && (
								<PhoneListSection label="Playlists" titled={false}>
									{shown.map((p) => (
										<PlaylistRow key={p.id} playlist={p} entries={playlists.entries(p)} />
									))}
								</PhoneListSection>
							)}
							{shownSmart.length > 0 && (
								<PhoneListSection label="Smart playlists">
									{shownSmart.map((p) => (
										<SmartRow key={p.id} playlist={p} entries={smart.entries(p)} />
									))}
								</PhoneListSection>
							)}
							<HiddenRow
								what="playlists"
								items={[
									...all
										.filter((p) => p.hidden)
										.map((p) => ({
											name: p.name,
											onShow: () => playlists.unhide(shareablePlaylist(p)),
										})),
									...allSmart
										.filter((p) => p.hidden)
										.map((p) => ({
											name: p.name,
											onShow: () => smart.unhide(shareableSmart(p)),
										})),
								]}
							/>
						</div>
					);
				}}
			</Loaded>
			{playlists.dialogs}
			{smart.dialogs}
		</Page>
	);
}

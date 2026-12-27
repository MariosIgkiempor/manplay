import { useQuery } from "@tanstack/react-query";
import { CircleArrowDown, ListMusic, Plus, Sparkles } from "lucide-react";
import { ScopeMark } from "#/components/item-sharing.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import type { MenuEntry } from "#/components/menu.tsx";
import { EmptyState, Page } from "#/components/page.tsx";
import { Cover } from "#/components/page-header.tsx";
import { SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { HiddenRow, PhoneListRow, PhoneListSection } from "#/components/phone/phone-list.tsx";
import { LIST_ART, PhoneSmartRows, usePhoneSmartMenu } from "#/components/phone/phone-smart.tsx";
import { Button } from "#/components/ui/button.tsx";
import { type Playlist, playlistTracks } from "#/lib/api.ts";
import { duration } from "#/lib/format.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import { askName, nonBlankName } from "#/lib/phone-name.ts";
import { shareablePlaylist, usePlaylistMenu } from "#/lib/use-playlist-menu.tsx";
import { useCreateSmartPlaylist } from "#/lib/use-smart.ts";
import { shareableSmart } from "#/lib/use-smart-playlist-menu.tsx";

/** A playlist stands as the smart ones under it do: a row of their tree with nothing under it. */
const TOP_ROW = { depth: 0, fold: null };

function PlaylistRow({ playlist, entries }: { playlist: Playlist; entries: readonly MenuEntry[] }) {
	const songs = useQuery({
		queryKey: ["playlist-tracks", playlist.id],
		queryFn: () => playlistTracks(playlist.id),
	}).data;
	const seconds = (songs ?? []).reduce((sum, t) => sum + (t.durationMs ?? 0), 0) / 1000;
	return (
		<PhoneListRow
			link={{ to: "/playlists/$id", params: { id: String(playlist.id) } }}
			tree={TOP_ROW}
			art={<Cover tracks={songs ?? []} fallback={<ListMusic />} className={LIST_ART} />}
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

/** The phone's Playlists tab: every playlist, then the smart ones in their folders. */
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
			action={{
				label: "New playlist",
				icon: <Plus />,
				onSelect: () =>
					openPhoneMenu({
						kind: "entries",
						name: "New playlist",
						head: <SheetHead title="New" />,
						entries: [
							{ label: "Playlist", icon: <ListMusic />, onSelect: nameNew },
							{ label: "Smart playlist", icon: <Sparkles />, onSelect: nameNewSmart },
							"separator",
							...smart.newFolders,
						],
					}),
			}}
		>
			<Loaded
				queries={[playlists.playlists, smart.list, smart.tree]}
				what="your playlists"
				placeholder={<ListPlaceholder rows={6} />}
			>
				{(all, allSmart, tree) => {
					const shown = all.filter((p) => !p.hidden);
					return (
						<div ref={list}>
							{shown.length === 0 && tree.length === 0 && (
								<EmptyState
									icon={<ListMusic />}
									title="No playlists yet"
									action={<Button onClick={nameNew}>New playlist</Button>}
								/>
							)}
							{shown.length > 0 && (
								<PhoneListSection label="Playlists" titled={false}>
									{shown.map((p) => (
										<PlaylistRow key={p.id} playlist={p} entries={playlists.entries(p)} />
									))}
								</PhoneListSection>
							)}
							{tree.length > 0 && (
								<PhoneListSection label="Smart playlists">
									<PhoneSmartRows nodes={tree} playlists={allSmart} menu={smart} />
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

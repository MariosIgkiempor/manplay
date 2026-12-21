import {
	Activity,
	ChevronLeft,
	ChevronRight,
	CircleArrowDown,
	Clock,
	Cloud,
	HardDrive,
	Music,
} from "lucide-react";
import { type ReactNode, useMemo, useRef } from "react";
import { AlbumArt } from "#/components/album-art.tsx";
import { ArtistLinks } from "#/components/artist-links.tsx";
import { CoverPicker } from "#/components/cover-picker.tsx";
import { EditLines, EditLog, EditMoment } from "#/components/library-history-list.tsx";
import { NotThere, Section } from "#/components/page.tsx";
import { type Fact, PANEL_ART, PanelHeader } from "#/components/panel-header.tsx";
import { Song } from "#/components/song.tsx";
import { SyncBadge } from "#/components/sync-badge.tsx";
import { TagEditor } from "#/components/tag-editor.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Button } from "#/components/ui/button.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { PanelBarActions, useHasPanelBar } from "#/context/panel-bar.tsx";
import { albumOfSong, syncState } from "#/lib/albums.ts";
import type { Track } from "#/lib/api.ts";
import { holdingSongs } from "#/lib/destination-role.ts";
import { clock, formatBytes } from "#/lib/format.ts";
import { groupEdits } from "#/lib/library-history.ts";
import { formatBpm, keyName } from "#/lib/musical-key.ts";
import { isOnDevice } from "#/lib/on-device.ts";
import {
	useDevice,
	useEditHistory,
	useLibraryHome,
	useSyncTargets,
	useTracks,
} from "#/lib/queries.ts";
import { tagTargetFor } from "#/lib/tag-target.ts";
import { useShortcut, useShortcutLabel } from "#/lib/use-shortcuts.ts";
import { useSongSteps } from "#/lib/use-song-steps.ts";

/**
 * The file's size, and in a Remote Library whether it is on this device (`here`) or streamed.
 */
function sizeFact(track: Track, here: boolean | null): Fact {
	const label = formatBytes(track.size);
	if (here === null) {
		return { icon: <HardDrive />, label, title: "File size" };
	}
	return here
		? { icon: <CircleArrowDown />, label, title: "On this device" }
		: { icon: <Cloud />, label, title: "Streamed from the Remote Library" };
}

/**
 * One song in the left split: its metadata. The beat grid and cues are edited on the deck above
 * the player. `list` is the songs the Previous / Next buttons step through.
 */
export function SongPanel({
	trackId,
	list,
}: {
	trackId: number;
	list: readonly number[] | undefined;
}) {
	const tracks = useTracks();
	const targets = useSyncTargets();
	const { songs } = useDevice();
	const remote = useLibraryHome().data?.kind === "target";
	const track = tracks.data?.find((t) => t.id === trackId);
	if (!track) {
		return <NotThere what="song" read={tracks} />;
	}
	const coverAlbum = albumOfSong(track, tracks.data ?? []);
	const facts = [
		track.durationMs !== null && {
			icon: <Clock />,
			label: clock(track.durationMs / 1000),
			title: "Length",
		},
		track.bpm !== null && { icon: <Activity />, label: formatBpm(track.bpm), title: "BPM" },
		track.key !== null && {
			icon: null,
			label: <KeyChip musicalKey={track.key} className="pointer-events-none" />,
			title: keyName(track.key) ?? "Key",
		},
		sizeFact(track, remote ? isOnDevice(track, songs) : null),
	].filter((f) => f !== false) as Fact[];
	return (
		<div className="pb-8">
			<Song song={track}>
				<PanelHeader
					kind={
						<>
							<Music /> Song
						</>
					}
					title={track.title}
					subtitle={<ArtistLinks artist={track.artist} icon />}
					meta={<Song.Album />}
					art={
						<CoverPicker paths={track.path} name={track.title} album={coverAlbum}>
							<AlbumArt trackId={track.id} className={PANEL_ART} />
						</CoverPicker>
					}
					tracks={[track]}
					facts={facts}
				/>
			</Song>
			<SongBarActions
				badge={<SyncBadge state={syncState([track], holdingSongs(targets.data ?? []).length)} />}
				nav={<TrackNav trackId={trackId} list={list} />}
			/>
			<SongMetadata track={track} />
			<SongHistory trackId={track.id} />
		</div>
	);
}

/**
 * Whether the song is synced, then the song stepper, at the end of the panel's top bar beside
 * Close; after the header without a top bar.
 */
function SongBarActions({ badge, nav }: { badge: ReactNode; nav: ReactNode }) {
	const content = (
		<div className="order-1 flex items-center gap-1.5 pl-1">
			<span className="grid size-7 place-items-center empty:hidden">{badge}</span>
			{nav}
		</div>
	);
	return useHasPanelBar() ? (
		<PanelBarActions>{content}</PanelBarActions>
	) : (
		<div className="flex justify-end px-5 pt-2">{content}</div>
	);
}

/** Edits to this song lately, newest first: its tags, playlists, BPM, key and file, and who made them. */
function SongHistory({ trackId }: { trackId: number }) {
	const history = useEditHistory({ trackId }, 50);
	return (
		<Section title="History" className="pt-6 sm:px-3">
			<EditLog history={history} empty="No edits to this song">
				{(entries) => (
					<Timeline>
						{groupEdits(entries).map((group) => (
							<EditMoment key={group.key} group={group} className="px-4">
								<EditLines entries={group.entries} />
							</EditMoment>
						))}
					</Timeline>
				)}
			</EditLog>
		</Section>
	);
}

function SongMetadata({ track }: { track: Track }) {
	const target = useMemo(() => tagTargetFor([track]), [track]);
	if (!target) {
		return null;
	}
	return <TagEditor key={track.path} target={target} embedded />;
}

/** Previous and next song of the list, also on [ and ] (`useSongSteps`). */
function TrackNav({ trackId, list }: { trackId: number; list: readonly number[] | undefined }) {
	const detail = useDetail();
	const { at, count, prev, next, go } = useSongSteps(trackId, list);
	const goRef = useRef(go);
	goRef.current = go;

	// Only while the panel still shows a song.
	const enabled = useRef(false);
	enabled.current = detail.view?.kind === "song";
	useShortcut("prevSong", () => enabled.current && goRef.current(-1));
	useShortcut("nextSong", () => enabled.current && goRef.current(1));
	const prevKey = useShortcutLabel("prevSong");
	const nextKey = useShortcutLabel("nextSong");

	if (at < 0 || count < 2) {
		return null;
	}
	return (
		<div className="flex items-center gap-0.5 text-muted-foreground text-xs">
			<Button
				size="icon-sm"
				variant="ghost"
				aria-label="Previous song"
				disabled={!prev}
				data-hint={prev ? `${prev.title}${prevKey ? ` (${prevKey})` : ""}` : undefined}
				onClick={() => goRef.current(-1)}
			>
				<ChevronLeft />
			</Button>
			<span className="min-w-12 whitespace-nowrap text-center tabular-nums max-sm:sr-only">
				{at + 1} of {count}
			</span>
			<Button
				size="icon-sm"
				variant="ghost"
				aria-label="Next song"
				disabled={!next}
				data-hint={next ? `${next.title}${nextKey ? ` (${nextKey})` : ""}` : undefined}
				onClick={() => goRef.current(1)}
			>
				<ChevronRight />
			</Button>
		</div>
	);
}

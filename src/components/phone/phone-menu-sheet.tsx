import { Check, ChevronRight, ListMusic, ListPlus, Music, Plus } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type { MenuSubmenu } from "#/components/menu.tsx";
import { Cover } from "#/components/page-header.tsx";
import {
	BottomSheet,
	EntryPages,
	EntryRows,
	PushedHead,
	SHEET_BLOCK,
	SheetHead,
	SheetRow,
} from "#/components/phone/bottom-sheet.tsx";
import { SongLine } from "#/components/phone/song-line.tsx";
import { CHIP, CHIP_OFF, TagChip } from "#/components/phone/tag-chip.tsx";
import { Song } from "#/components/song.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { useDetail } from "#/context/detail-context.ts";
import type { Track } from "#/lib/api.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { splitNames } from "#/lib/names.ts";
import { ROWS } from "#/lib/page-layout.ts";
import { closePhoneMenu, type PhoneMenu, usePhoneMenu } from "#/lib/phone-menu.ts";
import { usePhonePlayer } from "#/lib/phone-player-open.ts";
import { useTracks } from "#/lib/queries.ts";
import { type TrackMenu, useTrackMenuEntries } from "#/lib/track-menu.tsx";
import { tourTarget, yourTagId } from "#/lib/tutorial-script.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { useAddToPlaylist } from "#/lib/use-add-to-playlist.ts";
import { useTagTracks } from "#/lib/use-tag-tracks.ts";
import { cn } from "#/lib/utils.ts";
import { FIGURE } from "#/lib/vinyl.ts";

/** The artists of several songs, each once. */
const artistsOf = (tracks: readonly Track[]) =>
	[...new Set(tracks.flatMap((t) => splitNames(t.artist)))].join(", ");

/** What the sheet is about: the song's cover, title, artist, BPM and key, or which songs. */
function Who({ tracks, label }: { tracks: readonly Track[]; label: string }) {
	const one = tracks.length === 1 ? tracks[0] : undefined;
	return (
		<SheetHead
			art={<Cover tracks={tracks} fallback={<Music />} className="size-14 rounded-md shadow-sm" />}
			title={one ? one.title : label}
		>
			{one ? (
				<Song song={one}>
					<SongLine className="text-sm" />
				</Song>
			) : (
				<span className="truncate">{artistsOf(tracks)}</span>
			)}
		</SheetHead>
	);
}

/** How many tags show before "more": the song's own, then the library's first ones. */
const CHIPS_SHOWN = 8;

/**
 * The library's tags as chips: lit on the songs that have them, pressed to put on or take off.
 * The songs' own come first; New makes a tag and puts it on.
 */
function TagChips({ tracks, onChange }: { tracks: readonly Track[]; onChange: () => void }) {
	const tagging = useTagTracks(tracks);
	const { tags } = tagging;
	const yours = yourTagId(tags);
	const tag = (tagName: string) => {
		tagging.tag(tagName);
		onChange();
	};
	const untag = (tagName: string) => {
		tagging.untag(tagName);
		onChange();
	};
	const [all, setAll] = useState(false);
	const [naming, setNaming] = useState(false);
	const [name, setName] = useState("");
	// The songs' own tags as the sheet opened, so a chip stays where it is as it is pressed.
	const [own, setOwn] = useState(
		() =>
			new Set(
				(tracks[0]?.tags ?? [])
					.map((n) => n.toLowerCase())
					.filter((n) => tracks.every((t) => t.tags.some((x) => x.toLowerCase() === n))),
			),
	);
	const isOwn = (tagName: string) => own.has(tagName.toLowerCase());
	const on = tags.filter((t) => isOwn(t.name));
	const off = tags.filter((t) => !isOwn(t.name));
	const shownOff = all ? off : off.slice(0, Math.max(0, CHIPS_SHOWN - on.length));
	const hidden = off.length - shownOff.length;
	const create = (e: FormEvent) => {
		e.preventDefault();
		if (name.trim() !== "") {
			tag(name.trim());
			// With the songs' own, so it does not hide behind "more".
			setOwn(new Set([...own, name.trim().toLowerCase()]));
		}
		setName("");
		setNaming(false);
	};
	return (
		<section aria-label="Tags" className="px-5 pt-3 pb-4">
			<h3 className={typeScale.eyebrow}>Tag</h3>
			<div className="mt-2.5 flex flex-wrap gap-2">
				{[...on, ...shownOff].map((t) => (
					<TagChip
						key={t.name}
						on={tagging.isOn(t.name)}
						onClick={() => (tagging.isOn(t.name) ? untag(t.name) : tag(t.name))}
						{...(t.id === yours ? tourTarget("song-tag") : {})}
					>
						<TagName name={t.name} section="pickers" />
					</TagChip>
				))}
				{hidden > 0 && (
					<button
						type="button"
						onClick={() => setAll(true)}
						className={cn(CHIP, CHIP_OFF, "text-muted-foreground")}
					>
						{hidden.toLocaleString()} more
					</button>
				)}
				{naming ? (
					<form onSubmit={create} className="flex min-w-40 flex-1 gap-1.5">
						<Input
							autoFocus
							value={name}
							onChange={(e) => setName(e.target.value)}
							onBlur={() => name.trim() === "" && setNaming(false)}
							aria-label="New tag"
							placeholder="Name"
							className="rounded-full"
						/>
						<Button type="submit" size="sm" className="h-11 rounded-full">
							Add
						</Button>
					</form>
				) : (
					<button
						type="button"
						onClick={() => setNaming(true)}
						className={cn(CHIP, CHIP_OFF, "gap-1")}
					>
						<Plus aria-hidden="true" /> New
					</button>
				)}
			</div>
		</section>
	);
}

/** The playlists, ticked where they hold the songs: a press puts them in or takes them out. */
function PlaylistRows({ tracks, onChange }: { tracks: readonly Track[]; onChange: () => void }) {
	const { playlists, holding, add, remove } = useAddToPlaylist(tracks);
	const [name, setName] = useState("");
	const field = useRef<HTMLInputElement>(null);
	const rows = useListMotion();
	// The playlist just made, until its row is drawn: the library's order puts it anywhere.
	const [made, setMade] = useState<string | null>(null);
	const madeRow = (row: HTMLElement | null) => {
		if (row) {
			row.scrollIntoView({ block: "center", behavior: "smooth" });
			setMade(null);
		}
	};
	return (
		<>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					if (name.trim() !== "") {
						add(name.trim(), true);
						onChange();
						setMade(name.trim().toLowerCase());
						setName("");
						field.current?.blur();
					}
				}}
				className="flex gap-2 px-5 pb-3"
			>
				<Input
					ref={field}
					value={name}
					enterKeyHint="done"
					onChange={(e) => setName(e.target.value)}
					aria-label="New playlist"
					placeholder="New playlist"
					className="h-11"
					{...tourTarget("song-playlist-name")}
				/>
				<Button type="submit" className="h-11 px-5" disabled={name.trim() === ""}>
					Add
				</Button>
			</form>
			<div ref={rows} className={cn(ROWS, "border-hairline border-t")}>
				{playlists.map((p) => {
					const holds = holding.has(p.id);
					return (
						<SheetRow
							key={p.id}
							ref={p.name.toLowerCase() === made ? madeRow : undefined}
							icon={<ListMusic />}
							label={p.name}
							trailing={
								holds ? (
									<Check aria-label="Holds them" className="text-primary" />
								) : (
									<span className={cn(FIGURE, "text-muted-foreground text-xs")}>
										{p.trackCount.toLocaleString()}
									</span>
								)
							}
							onPress={() => {
								if (holds) {
									remove(p.name);
								} else {
									add(p.name, false);
								}
								onChange();
							}}
						/>
					);
				})}
			</div>
		</>
	);
}

/**
 * The songs as the library has them now, so the sheet follows its own edits (a tag put on lights
 * its chip). Songs that are not the library's (a drive's) stay as they were given.
 */
function useFresh(tracks: readonly Track[]): readonly Track[] {
	const library = useTracks().data;
	return useMemo(() => {
		const byId = new Map((library ?? []).map((t) => [t.id, t]));
		return tracks.map((t) => byId.get(t.id) ?? t);
	}, [tracks, library]);
}

/** A song's own page of the sheet, or songs': the library's tags as chips and the song menu's rows. */
function SongPages({ menu }: { menu: TrackMenu }) {
	const tracks = useFresh(menu.tracks);
	const top = useDetail().view;
	const overPages = usePhonePlayer().open;
	// As the sheet opened, so its rows stay as it sinks away over what one of them opened.
	const [page] = useState(overPages ? null : top);
	const { play, edits } = useTrackMenuEntries({ ...menu, tracks, page });
	const [pushed, setPushed] = useState<"playlists" | MenuSubmenu | null>(null);
	// Tags and playlists leave the sheet open for another one: the songs are done with as it goes.
	const changed = useRef(false);
	const onChange = () => {
		changed.current = true;
	};
	const { onDone } = menu;
	useEffect(() => () => (changed.current ? onDone?.() : undefined), [onDone]);
	if (pushed === "playlists") {
		return (
			<>
				<PushedHead title="Add to playlist" onBack={() => setPushed(null)} />
				<PlaylistRows tracks={tracks} onChange={onChange} />
			</>
		);
	}
	if (pushed !== null) {
		return (
			<>
				<PushedHead title={pushed.label} onBack={() => setPushed(null)} />
				<EntryRows entries={pushed.items} onPicked={closePhoneMenu} onSubmenu={setPushed} />
			</>
		);
	}
	return (
		<>
			<Who tracks={tracks} label={menu.label} />
			<TagChips tracks={tracks} onChange={onChange} />
			<EntryRows entries={play} onPicked={closePhoneMenu} onSubmenu={setPushed} />
			<div className={SHEET_BLOCK}>
				<SheetRow
					icon={<ListPlus />}
					label="Add to playlist"
					trailing={<ChevronRight className="text-muted-foreground/60" />}
					tour="song-playlist"
					onPress={() => setPushed("playlists")}
				/>
			</div>
			<EntryRows entries={edits} onPicked={closePhoneMenu} onSubmenu={setPushed} />
		</>
	);
}

/**
 * The phone's one menu, at the foot of the screen: opened by holding a song, a playlist, a tag or
 * any row with a menu, or by a header's `⋯`. Songs show their cover and the library's tags as
 * chips over the song menu's rows.
 */
export function PhoneMenuSheet() {
	const menu = usePhoneMenu();
	// While it sinks away it keeps showing what it held. Each opening starts at its first page.
	const [kept, setKept] = useState<{ menu: PhoneMenu; opening: number } | null>(null);
	if (menu !== null && menu !== kept?.menu) {
		setKept({ menu, opening: (kept?.opening ?? 0) + 1 });
	}
	if (kept === null) {
		return null;
	}
	const { menu: held, opening } = kept;
	return (
		<BottomSheet
			open={menu !== null}
			label={held.kind === "songs" ? held.menu.label : held.name}
			onClose={closePhoneMenu}
		>
			{held.kind === "songs" ? (
				<SongPages key={opening} menu={held.menu} />
			) : (
				<EntryPages
					key={opening}
					head={held.head}
					entries={held.entries}
					onPicked={closePhoneMenu}
				/>
			)}
		</BottomSheet>
	);
}

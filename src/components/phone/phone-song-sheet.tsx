import { Check, ChevronLeft, ChevronRight, ListMusic, ListPlus, Plus } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { AlbumArt } from "#/components/album-art.tsx";
import type { MenuEntry, MenuSubmenu } from "#/components/menu.tsx";
import { PhoneSheet, useSheetPresence } from "#/components/phone/phone-sheet.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import type { Track } from "#/lib/api.ts";
import { formatBpm } from "#/lib/musical-key.ts";
import { ROWS } from "#/lib/page-layout.ts";
import { closeSongSheet, useSongSheet } from "#/lib/phone-song-sheet.ts";
import { useTracks } from "#/lib/queries.ts";
import { tagLeaf } from "#/lib/tag-tree.ts";
import { type TrackMenu, useTrackMenuEntries } from "#/lib/track-menu.tsx";
import { typeScale } from "#/lib/type-scale.ts";
import { useAddToPlaylist } from "#/lib/use-add-to-playlist.ts";
import { useTagTracks } from "#/lib/use-tag-tracks.ts";
import { cn } from "#/lib/utils.ts";
import { FIGURE } from "#/lib/vinyl.ts";

/** A row of the sheet, as tall as a finger needs. */
function SheetRow({
	icon,
	label,
	trailing,
	destructive = false,
	disabled = false,
	onPress,
}: {
	icon: ReactNode;
	label: string;
	trailing?: ReactNode;
	destructive?: boolean | undefined;
	disabled?: boolean | undefined;
	onPress: () => void;
}) {
	return (
		<button
			type="button"
			disabled={disabled}
			onClick={onPress}
			className={cn(
				"flex min-h-12 w-full items-center gap-3.5 px-5 py-2.5 text-left text-[0.96875rem] outline-none active:bg-foreground/[0.05] focus-visible:bg-muted/60 disabled:opacity-50 [&_svg]:size-5 [&_svg]:shrink-0",
				destructive && "text-destructive",
			)}
		>
			<span className={cn(!destructive && "text-muted-foreground")}>{icon}</span>
			<span className="min-w-0 flex-1 truncate">{label}</span>
			{trailing}
		</button>
	);
}

type Shown = Exclude<MenuEntry, "separator" | false | null | undefined>;

/** Menu entries in blocks, a block for each run between separators. */
function blocksOf(entries: readonly MenuEntry[]): Shown[][] {
	const blocks: Shown[][] = [[]];
	for (const entry of entries) {
		if (entry === "separator") {
			blocks.push([]);
		} else if (entry) {
			blocks.at(-1)?.push(entry);
		}
	}
	return blocks.filter((b) => b.length > 0);
}

/** The song menu's entries as rows; a row with more rows under it opens them in the sheet. */
function EntryRows({
	entries,
	onSubmenu,
}: {
	entries: readonly MenuEntry[];
	onSubmenu: (entry: MenuSubmenu) => void;
}) {
	return blocksOf(entries).map((block) => (
		<div
			key={block.map((e) => e.label).join("|")}
			className={cn(ROWS, "border-hairline border-t-8 border-t-foreground/[0.035]")}
		>
			{block.map((entry) =>
				"items" in entry ? (
					<SheetRow
						key={entry.label}
						icon={entry.icon}
						label={entry.label}
						disabled={entry.disabled}
						trailing={<ChevronRight className="text-muted-foreground/60" />}
						onPress={() => onSubmenu(entry)}
					/>
				) : (
					<SheetRow
						key={entry.label}
						icon={entry.icon}
						label={entry.label}
						destructive={entry.destructive}
						disabled={entry.disabled}
						onPress={() => {
							closeSongSheet();
							entry.onSelect();
						}}
					/>
				),
			)}
		</div>
	));
}

/** What the sheet is about: the song's cover, title, artist, BPM and key, or how many songs. */
function Who({ tracks, label }: { tracks: readonly Track[]; label: string }) {
	const [first] = tracks;
	const one = tracks.length === 1 ? first : undefined;
	return (
		<div className="flex items-center gap-3 px-5 pb-3.5">
			{first && <AlbumArt trackId={first.id} className="size-14 shrink-0 rounded-md shadow-sm" />}
			<div className="min-w-0">
				<p className="truncate font-semibold text-[1.0625rem]">{one ? one.title : label}</p>
				<p className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-sm">
					{one ? (
						<>
							<span className="min-w-0 truncate">{one.artist}</span>
							{one.bpm !== null && <span className={FIGURE}>· {formatBpm(one.bpm)}</span>}
							{one.key !== null && <KeyChip musicalKey={one.key} />}
						</>
					) : (
						`${tracks.length.toLocaleString()} songs`
					)}
				</p>
			</div>
		</div>
	);
}

const CHIP =
	"press-squash rounded-full px-3 py-1.5 text-[0.84375rem] outline-none focus-visible:ring-2 focus-visible:ring-ring/60";

/** How many tags show before "more": the song's own, then the library's first ones. */
const CHIPS_SHOWN = 8;

/**
 * The library's tags as chips: lit on the songs that have them, pressed to put on or take off.
 * The songs' own come first; New makes a tag and puts it on.
 */
function TagChips({ tracks }: { tracks: readonly Track[] }) {
	const { tags, tag, untag } = useTagTracks(tracks);
	const [all, setAll] = useState(false);
	const [naming, setNaming] = useState(false);
	const [name, setName] = useState("");
	// The songs' own tags as the sheet opened, so a chip stays where it is as it is pressed.
	const [own] = useState(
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
		}
		setName("");
		setNaming(false);
	};
	return (
		<section aria-label="Tags" className="border-hairline border-t px-5 pt-3 pb-3.5">
			<h3 className={typeScale.eyebrow}>Tag</h3>
			<div className="mt-2.5 flex flex-wrap gap-1.5">
				{[...on, ...shownOff].map((t) => (
					<button
						key={t.name}
						type="button"
						aria-pressed={t.checked}
						onClick={() => (t.checked ? untag(t.name) : tag(t.name))}
						className={cn(
							CHIP,
							t.checked
								? "bg-primary text-primary-foreground"
								: "bg-foreground/[0.06] text-foreground",
						)}
					>
						{tagLeaf(t.name)}
					</button>
				))}
				{hidden > 0 && (
					<button
						type="button"
						onClick={() => setAll(true)}
						className={cn(CHIP, "bg-foreground/[0.06] text-muted-foreground")}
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
							placeholder="Name (a/b nests)"
							className="h-8 rounded-full"
						/>
						<Button type="submit" size="sm" className="h-8 rounded-full">
							Add
						</Button>
					</form>
				) : (
					<button
						type="button"
						onClick={() => setNaming(true)}
						className={cn(CHIP, "flex items-center gap-1 bg-foreground/[0.06] [&_svg]:size-3.5")}
					>
						<Plus aria-hidden="true" /> New
					</button>
				)}
			</div>
		</section>
	);
}

/** The playlists, ticked where they hold the songs: a press puts them in or takes them out. */
function PlaylistRows({ tracks }: { tracks: readonly Track[] }) {
	const { playlists, holding, add, remove } = useAddToPlaylist(tracks);
	const [name, setName] = useState("");
	return (
		<>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					if (name.trim() !== "") {
						add(name.trim(), true);
						setName("");
					}
				}}
				className="flex gap-2 px-5 pb-3"
			>
				<Input
					value={name}
					onChange={(e) => setName(e.target.value)}
					aria-label="New playlist"
					placeholder="New playlist"
				/>
				<Button type="submit" disabled={name.trim() === ""}>
					Add
				</Button>
			</form>
			<div className={cn(ROWS, "border-hairline border-t")}>
				{playlists.map((p) => {
					const holds = holding.has(p.id);
					return (
						<SheetRow
							key={p.id}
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
							onPress={() => (holds ? remove(p.name) : add(p.name, false))}
						/>
					);
				})}
			</div>
		</>
	);
}

/** A page of the sheet opened from one of its rows: its name, and the way back. */
function PushedHead({ title, onBack }: { title: string; onBack: () => void }) {
	return (
		<div className="flex items-center gap-2 px-3 pb-2">
			<button
				type="button"
				onClick={onBack}
				className="flex h-9 items-center rounded-md pr-2 text-[1.0625rem] text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-6"
			>
				<ChevronLeft aria-hidden="true" strokeWidth={2.25} />
				Back
			</button>
			<h3 className="min-w-0 flex-1 truncate pr-16 text-center font-semibold text-[0.9375rem]">
				{title}
			</h3>
		</div>
	);
}

type Pushed = { kind: "playlists" } | { kind: "submenu"; entry: MenuSubmenu } | null;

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

function SheetBody({ menu }: { menu: TrackMenu }) {
	const tracks = useFresh(menu.tracks);
	const { play, edits } = useTrackMenuEntries({ ...menu, tracks });
	const [pushed, setPushed] = useState<Pushed>(null);
	if (pushed?.kind === "playlists") {
		return (
			<>
				<PushedHead title="Add to playlist" onBack={() => setPushed(null)} />
				<PlaylistRows tracks={tracks} />
			</>
		);
	}
	if (pushed?.kind === "submenu") {
		return (
			<>
				<PushedHead title={pushed.entry.label} onBack={() => setPushed(null)} />
				<EntryRows
					entries={pushed.entry.items}
					onSubmenu={(entry) => setPushed({ kind: "submenu", entry })}
				/>
			</>
		);
	}
	const toSubmenu = (entry: MenuSubmenu) => setPushed({ kind: "submenu", entry });
	return (
		<>
			<Who tracks={tracks} label={menu.label} />
			<TagChips tracks={tracks} />
			<EntryRows entries={play} onSubmenu={toSubmenu} />
			<div className="border-hairline border-t-8 border-t-foreground/[0.035]">
				<SheetRow
					icon={<ListPlus />}
					label="Add to playlist"
					trailing={<ChevronRight className="text-muted-foreground/60" />}
					onPress={() => setPushed({ kind: "playlists" })}
				/>
			</div>
			<EntryRows entries={edits} onSubmenu={toSubmenu} />
		</>
	);
}

/**
 * The phone's song sheet, opened by a long press on a song (or the songs chosen, or an album):
 * it rises from the foot of the screen over a dimmed app, with the song at its top, the library's
 * tags as chips, and the song menu's rows. Pulled down, pressed outside, or Escape, it sinks away.
 */
export function PhoneSongSheet() {
	const menu = useSongSheet();
	const open = menu !== null;
	// While it sinks away it keeps showing what it held.
	const [kept, setKept] = useState<TrackMenu | null>(null);
	if (menu !== null && menu !== kept) {
		setKept(menu);
	}
	const { drawn, gone } = useSheetPresence(open);
	useEffect(() => {
		if (!open) {
			return;
		}
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeSongSheet();
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [open]);
	if (!(drawn && kept)) {
		return null;
	}
	return (
		<>
			<button
				type="button"
				aria-label="Close"
				tabIndex={-1}
				onClick={closeSongSheet}
				className={cn(
					"fixed inset-0 z-[60] bg-black/35 transition-opacity motion-leave",
					open ? "fade-in-0 animate-in duration-200" : "pointer-events-none opacity-0",
				)}
			/>
			<PhoneSheet
				open={open}
				label={kept.label}
				onDismiss={closeSongSheet}
				onClosed={() => {
					gone();
					setKept(null);
				}}
				className="top-auto z-[61] max-h-[88dvh] rounded-t-3xl bg-well pt-1 shadow-[0_-10px_30px_oklch(0_0_0/20%)]"
			>
				<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pt-2.5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
					<SheetBody key={kept.label} menu={kept} />
				</div>
			</PhoneSheet>
		</>
	);
}

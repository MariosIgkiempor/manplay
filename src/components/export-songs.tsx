import { Music } from "lucide-react";
import { useState } from "react";
import { AlbumArt } from "#/components/album-art.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import { pathArtUrl, type SongRef } from "#/lib/api.ts";
import type { SongGroup, SongGroupKind } from "#/lib/export-rows.ts";
import { listNames } from "#/lib/names.ts";
import { ROW_HOVER } from "#/lib/page-layout.ts";
import { cn } from "#/lib/utils.ts";

/** How many songs of a group show before all of them are asked for. */
const SHOWN = 200;

const HEADINGS: Record<SongGroupKind, { title: string; tone: string } | null> = {
	copy: { title: "To copy", tone: "text-success" },
	add: { title: "Added", tone: "text-success" },
	takeOut: { title: "Taken out", tone: "text-destructive" },
	delete: { title: "Deleted from the drive", tone: "text-destructive" },
	there: { title: "Already there", tone: "text-muted-foreground" },
	all: null,
};

/** A list's songs by what the export does with them, each group under its name. */
export function ExportSongs({ groups }: { groups: readonly SongGroup[] }) {
	return groups.map((group) => <Songs key={group.kind} group={group} />);
}

function Songs({ group }: { group: SongGroup }) {
	const [all, setAll] = useState(false);
	const heading = HEADINGS[group.kind];
	const count = group.songs.length;
	const shown = all ? group.songs : group.songs.slice(0, SHOWN);
	return (
		<section aria-label={heading?.title ?? "Songs"} className="pb-2">
			{heading && (
				<h4 className={cn("px-5 pt-2 pb-1 font-medium text-xs max-sm:px-4", heading.tone)}>
					{heading.title} <span className="tabular-nums">· {count.toLocaleString()}</span>
				</h4>
			)}
			<ul>
				{shown.map((song, place) => (
					// The same song can be listed twice, so its place makes the key unique.
					// biome-ignore lint/suspicious/noArrayIndexKey: see above
					<SongRow key={`${place}:${song.trackId ?? song.file}`} song={song} />
				))}
			</ul>
			{shown.length < count && (
				<button
					type="button"
					onClick={() => setAll(true)}
					className="touch-target px-5 py-1.5 text-muted-foreground text-xs hover:text-foreground max-sm:px-4"
				>
					Show all {count.toLocaleString()}
				</button>
			)}
		</section>
	);
}

function SongRow({ song }: { song: SongRef }) {
	return (
		<li
			className={cn(
				"grid grid-cols-[2rem_minmax(0,1fr)_2rem_2.25rem] items-center gap-x-2.5 px-5 py-1 max-sm:min-h-13 max-sm:grid-cols-[2.5rem_minmax(0,1fr)_2rem_2.25rem] max-sm:px-4",
				ROW_HOVER,
			)}
		>
			<SongArt song={song} />
			<span className="min-w-0">
				<span className="block truncate text-sm max-sm:text-md">{song.title || "Untitled"}</span>
				{song.artist && (
					<span className="block truncate text-muted-foreground text-xs">
						{listNames(song.artist)}
					</span>
				)}
			</span>
			<span className="text-right font-mono text-muted-foreground text-xs tabular-nums">
				{song.bpm ? Math.round(song.bpm) : "–"}
			</span>
			<span className="text-right font-mono text-muted-foreground text-xs">
				{song.key ? <KeyChip musicalKey={song.key} /> : "–"}
			</span>
		</li>
	);
}

function SongArt({ song }: { song: SongRef }) {
	const [failed, setFailed] = useState(false);
	const box = "size-8 overflow-hidden rounded max-sm:size-10";
	if (song.trackId !== null) {
		return <AlbumArt trackId={song.trackId} className={box} />;
	}
	if (song.file && !failed) {
		return (
			<img
				src={pathArtUrl(song.file)}
				alt=""
				loading="lazy"
				className={cn(box, "bg-muted object-cover")}
				onError={() => setFailed(true)}
			/>
		);
	}
	return (
		<span className={cn(box, "grid place-items-center bg-muted text-muted-foreground")}>
			<Music className="size-3.5" />
		</span>
	);
}

import { OpMark } from "#/components/change.tsx";
import { Song } from "#/components/song.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
import type { SongRef } from "#/lib/api.ts";
import type { SongGroup, SongGroupKind } from "#/lib/export-rows.ts";
import { OPS, type Op } from "#/lib/ops.ts";
import { ROW_HOVER } from "#/lib/page-layout.ts";
import { cn } from "#/lib/utils.ts";

/** How many songs of a group show before all of them are asked for. */
const SHOWN = 200;

/** Each group's name, beside the sign and colour of what the export does to its songs. */
const HEADINGS: Record<SongGroupKind, { title: string; op: Op } | null> = {
	copy: { title: "To copy", op: "upload" },
	add: { title: "Added", op: "add" },
	takeOut: { title: "Taken out", op: "remove" },
	delete: { title: "Deleted from the drive", op: "remove" },
	there: { title: "Already there", op: "skip" },
	all: null,
};

/** A list's songs by what the export does with them, each group under its name. */
export function ExportSongs({ groups }: { groups: readonly SongGroup[] }) {
	return groups.map((group) => <Songs key={group.kind} group={group} />);
}

function Songs({ group }: { group: SongGroup }) {
	const fold = useFold(group.songs, { first: SHOWN });
	const heading = HEADINGS[group.kind];
	return (
		<section aria-label={heading?.title ?? "Songs"} className="pb-2">
			{heading && (
				<h4
					className={cn(
						"flex items-center gap-1 px-5 pt-2 pb-1 font-medium text-xs max-sm:px-4",
						OPS[heading.op].text,
					)}
				>
					<OpMark op={heading.op} />
					<span>
						{heading.title}{" "}
						<span className="tabular-nums">· {group.songs.length.toLocaleString()}</span>
					</span>
				</h4>
			)}
			<ul>
				{fold.items.map((song, place) => (
					// The same song can be listed twice, so its place makes the key unique.
					// biome-ignore lint/suspicious/noArrayIndexKey: see above
					<SongRow key={`${place}:${song.trackId ?? song.file}`} song={song} />
				))}
			</ul>
			<Fold.More fold={fold} word="all" className="ml-3 max-sm:ml-2" />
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
			<Song song={song}>
				<Song.Cover size="sm" box="size-8 max-sm:size-10" />
				<Song.Names>
					<Song.Title className="max-sm:text-md" />
					<Song.Artist />
				</Song.Names>
				<Song.Bpm className="text-right text-muted-foreground text-xs" />
				<span className="text-right font-mono text-muted-foreground text-xs">
					<Song.Key>–</Song.Key>
				</span>
			</Song>
		</li>
	);
}

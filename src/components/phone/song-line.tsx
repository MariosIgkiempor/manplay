import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import type { Track } from "#/lib/api.ts";
import { formatBpm } from "#/lib/musical-key.ts";
import { listNames } from "#/lib/names.ts";
import { cn } from "#/lib/utils.ts";
import { FIGURE } from "#/lib/vinyl.ts";

/** The line under a song's title on a phone: who made it, its BPM and its key. */
export function SongLine({ track, className }: { track: Track; className?: string }) {
	const known = track.bpm !== null || track.key !== null;
	return (
		<span
			className={cn("flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs", className)}
		>
			{track.artist !== "" && <span className="min-w-0 truncate">{listNames(track.artist)}</span>}
			{track.artist !== "" && known && <span aria-hidden="true">·</span>}
			{track.bpm !== null && <span className={cn(FIGURE, "shrink-0")}>{formatBpm(track.bpm)}</span>}
			{track.key !== null && <KeyChip musicalKey={track.key} className="shrink-0" />}
		</span>
	);
}

import type { ReactNode } from "react";
import { Song } from "#/components/song.tsx";
import { cn } from "#/lib/utils.ts";

/**
 * The line under a song's title on a phone: who made it, its BPM and its key. Inside `<Song>`.
 * `children` stand in for it, such as why the song cannot be heard.
 */
export function SongLine({ className, children }: { className?: string; children?: ReactNode }) {
	return (
		<span
			className={cn("flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs", className)}
		>
			{children ?? (
				<>
					<Song.Artist className="text-[length:inherit]" />
					{/* Only between the two, when the song has both. */}
					<span aria-hidden="true" className="first:hidden last:hidden">
						·
					</span>
					<Song.Figures />
				</>
			)}
		</span>
	);
}

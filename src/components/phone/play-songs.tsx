import { Pause, Play } from "lucide-react";
import { usePlayer } from "#/context/player-context.ts";
import type { Track } from "#/lib/api.ts";
import { isPlayedFrom } from "#/lib/played-from.ts";

/**
 * Play at the end of a phone's header, the same on a song, an album, an artist, a playlist and a
 * tag. While what plays comes from there it pauses it, and then goes on.
 */
export function PlaySongs({ tracks }: { tracks: readonly Track[] }) {
	const player = usePlayer();
	if (tracks.length === 0) {
		return null;
	}
	const on = isPlayedFrom(player, tracks) && player.error === null;
	const pauses = on && player.playing;
	return (
		<button
			type="button"
			aria-label={pauses ? "Pause" : "Play"}
			onClick={() => (on ? player.toggle() : player.play(tracks, 0))}
			className="press-squash grid size-11 shrink-0 place-items-center rounded-full bg-foreground/[0.06] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-5"
		>
			{pauses ? (
				<Pause aria-hidden="true" fill="currentColor" strokeWidth={0} />
			) : (
				<Play aria-hidden="true" fill="currentColor" strokeWidth={0} />
			)}
		</button>
	);
}

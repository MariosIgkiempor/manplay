import { Pause, Play } from "lucide-react";
import { usePlayer } from "#/context/player-context.ts";
import type { Track } from "#/lib/api.ts";
import { NAV_MAIN_ATTRIBUTE } from "#/lib/nav-title-line.ts";
import { isPlayedFrom } from "#/lib/played-from.ts";

/**
 * Play among the round buttons of a phone's nav bar, the same on a song, an album, an artist, a
 * playlist and a tag, in the accent since it is what the screen is come to for. While what plays
 * comes from there it pauses it, and then goes on.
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
			{...{ [NAV_MAIN_ATTRIBUTE]: "" }}
			className="press-squash touch-target grid size-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-4"
		>
			{pauses ? (
				<Pause aria-hidden="true" fill="currentColor" strokeWidth={0} />
			) : (
				<Play aria-hidden="true" fill="currentColor" strokeWidth={0} />
			)}
		</button>
	);
}

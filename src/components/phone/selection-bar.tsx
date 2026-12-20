import { useQuery } from "@tanstack/react-query";
import { Ellipsis } from "lucide-react";
import { Button } from "#/components/ui/button.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { listPlaylists, type Playlist, type Track } from "#/lib/api.ts";
import {
	type Choice,
	chooseSongs,
	stopChoosing,
	useChoice,
	useChosenSongs,
	useSongListInFront,
} from "#/lib/choosing-songs.ts";
import { useExitGhost } from "#/lib/exit-ghost.ts";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import type { PhoneTab } from "#/lib/phone-tabs.ts";
import { useAddToPlaylist } from "#/lib/use-add-to-playlist.ts";

const SINK: Keyframe[] = [{ translate: "0 0" }, { translate: "0 60%" }];

/** Puts the chosen songs in the playlist they were chosen for. */
function AddChosen({
	songs,
	into,
	onAdded,
}: {
	songs: readonly Track[];
	into: Playlist;
	onAdded: () => void;
}) {
	const { add } = useAddToPlaylist(songs);
	return (
		<Button
			className="h-11"
			aria-label={`Add to ${into.name}`}
			onClick={() => {
				add(into.name, false);
				onAdded();
			}}
		>
			Add
		</Button>
	);
}

function Bar({
	tab,
	choice,
	openTab,
}: {
	tab: PhoneTab;
	choice: Choice;
	openTab: (tab: PhoneTab) => void;
}) {
	const leaving = useExitGhost(SINK);
	const songs = useChosenSongs(choice);
	const list = useSongListInFront(useDetail().view !== null);
	const playlists = useQuery({ queryKey: ["playlists"], queryFn: listPlaylists }).data;
	// One deleted meanwhile asks for nothing any more.
	const into = playlists?.find((p) => p.id === choice.into) ?? null;
	const label = `${songs.length.toLocaleString()} ${songs.length === 1 ? "song" : "songs"}`;
	const finish = () => {
		stopChoosing(tab);
		if (into) {
			// Back to the playlist that asked.
			openTab("playlists");
		}
	};
	const openMenu = () => {
		const shown = new Set(list?.current.ids);
		const allShown = songs.every((t) => shown.has(t.id));
		openPhoneMenu({
			kind: "songs",
			menu: {
				tracks: songs,
				label,
				// What a list adds is for its own songs.
				extra: allShown ? list?.current.menuExtra?.(songs) : undefined,
				order: null,
				onDone: finish,
			},
		});
	};
	return (
		<div ref={leaving}>
			<section
				data-exit
				aria-label="Chosen songs"
				className="flex animate-in items-center gap-1 rounded-2xl border border-hairline bg-well/95 py-1 pr-1 pl-4 text-sm shadow-lg backdrop-blur-md fade-in-0 slide-in-from-bottom-4 motion-pop transition-none motion-reduce:animate-none"
			>
				<span className="min-w-0 flex-1 truncate font-medium tabular-nums">
					{songs.length > 0
						? label
						: into
							? `Tap songs for “${into.name}”`
							: "Tap the songs you want"}
				</span>
				{list && (
					<Button
						variant="ghost"
						className="h-11"
						onClick={() => chooseSongs(tab, list.current.ids)}
					>
						All
					</Button>
				)}
				{songs.length > 0 && !into && (
					<Button
						variant="ghost"
						aria-label={`More for ${label}`}
						aria-haspopup="menu"
						className="size-11 text-muted-foreground"
						onClick={openMenu}
					>
						<Ellipsis />
					</Button>
				)}
				<Button variant="ghost" className="h-11 text-primary" onClick={finish}>
					{into ? "Cancel" : "Done"}
				</Button>
				{songs.length > 0 && into && <AddChosen songs={songs} into={into} onAdded={finish} />}
			</section>
		</div>
	);
}

/**
 * What can be done to the songs chosen in `tab`, as a card over the small player. It stays on
 * every screen of the tab, so a choice some list does not show is still counted and dealt with.
 */
export function SelectionBar({
	tab,
	openTab,
}: {
	tab: PhoneTab;
	openTab: (tab: PhoneTab) => void;
}) {
	const choice = useChoice(tab);
	return choice && <Bar key={tab} tab={tab} choice={choice} openTab={openTab} />;
}

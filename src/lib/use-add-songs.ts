import { useNavigate } from "@tanstack/react-router";
import { startChoosing } from "#/lib/choosing-songs.ts";
import { useLibraryView } from "#/lib/queries.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

type PlaylistId = number;

/**
 * Opens the library's songs, where songs are put on a playlist or tag. On a phone they are being
 * chosen as it opens, for the playlist `into` when there is one.
 */
export function useAddSongs(into: PlaylistId | null = null): () => void {
	const navigate = useNavigate();
	const phone = usePhoneLayout();
	const { setView } = useLibraryView();
	return () => {
		setView("songs");
		void navigate({ to: "/" }).then(() => {
			if (phone) {
				startChoosing("library", { into });
			}
		});
	};
}

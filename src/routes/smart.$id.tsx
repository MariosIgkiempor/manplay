import { createFileRoute } from "@tanstack/react-router";
import { Loaded, SongsPlaceholder } from "#/components/loaded.tsx";
import { EmptyState } from "#/components/page.tsx";
import { Screen } from "#/components/screen.tsx";
import { SmartPlaylistView } from "#/components/smart-playlist-view.tsx";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { useSmartPlaylists } from "#/lib/use-smart.ts";

export const Route = createFileRoute("/smart/$id")({ component: SmartPlaylistPage });

function SmartPlaylistPage() {
	const { id } = Route.useParams();
	const list = useSmartPlaylists();
	const phone = usePhoneLayout();
	const playlist = list.data?.find((p) => p.id === Number(id));
	if (playlist) {
		return <SmartPlaylistView key={playlist.id} playlist={playlist} />;
	}
	return (
		<Screen>
			<Loaded queries={[list]} what="this smart playlist" placeholder={<SongsPlaceholder />}>
				{() => (
					<EmptyState kind="gone" title="This smart playlist is gone">
						{phone ? "It was deleted." : "It was deleted. Pick another from the sidebar."}
					</EmptyState>
				)}
			</Loaded>
		</Screen>
	);
}

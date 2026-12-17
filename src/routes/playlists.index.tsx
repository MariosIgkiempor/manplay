import { createFileRoute } from "@tanstack/react-router";
import { Page } from "#/components/page.tsx";
import { SidebarPlaylists } from "#/components/sidebar-playlists.tsx";
import { SidebarSmartPlaylists } from "#/components/sidebar-smart-playlists.tsx";

export const Route = createFileRoute("/playlists/")({ component: PlaylistsPage });

/** Every playlist, on a page of its own where there is no sidebar to list them. */
function PlaylistsPage() {
	return (
		<Page title="Playlists">
			<div className="touch-rows space-y-4">
				<SidebarPlaylists />
				<SidebarSmartPlaylists />
			</div>
		</Page>
	);
}

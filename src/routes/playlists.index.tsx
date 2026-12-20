import { createFileRoute, Navigate } from "@tanstack/react-router";
import { PhonePlaylists } from "#/components/phone/phone-playlists.tsx";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

export const Route = createFileRoute("/playlists/")({ component: PlaylistsPage });

/** Every playlist, on a page of its own where there is no sidebar to list them. */
function PlaylistsPage() {
	return usePhoneLayout() ? <PhonePlaylists /> : <Navigate to="/" replace />;
}

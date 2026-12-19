import { createFileRoute } from "@tanstack/react-router";
import { RemoteLibraryPage } from "#/components/remote-library.tsx";
import { remoteSearchSchema } from "#/lib/place-routes.ts";

export const Route = createFileRoute("/remote/")({
	validateSearch: (search) => remoteSearchSchema.parse(search),
	component: RemoteRoute,
});

function RemoteRoute() {
	const { tab, review } = Route.useSearch();
	return <RemoteLibraryPage tab={tab} review={review} />;
}

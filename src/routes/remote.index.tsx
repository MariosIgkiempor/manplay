import { createFileRoute, redirect } from "@tanstack/react-router";
import { RemoteLibraryPage } from "#/components/remote-library.tsx";
import { historyOfOldRemoteTab } from "#/lib/history-views.ts";
import { remoteAddressSchema } from "#/lib/place-routes.ts";

export const Route = createFileRoute("/remote/")({
	validateSearch: (search) => remoteAddressSchema.parse(search),
	beforeLoad: ({ search }) => {
		if (search.tab === "history") {
			throw redirect({ to: "/history", search: historyOfOldRemoteTab(search), replace: true });
		}
	},
	component: RemoteRoute,
});

function RemoteRoute() {
	const search = Route.useSearch();
	return search.tab === "history" ? null : (
		<RemoteLibraryPage tab={search.tab} review={search.review} />
	);
}

import { createFileRoute } from "@tanstack/react-router";
import { AddRemotePage } from "#/components/add-remote-page.tsx";
import { remoteAddSearchSchema } from "#/lib/place-routes.ts";

export const Route = createFileRoute("/remote/add")({
	validateSearch: (search) => remoteAddSearchSchema.parse(search),
	component: AddRemoteRoute,
});

function AddRemoteRoute() {
	const { intent, service } = Route.useSearch();
	return <AddRemotePage key={service ?? "pick"} intent={intent} service={service} />;
}

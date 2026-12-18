import { createFileRoute } from "@tanstack/react-router";
import { AddBackupPage } from "#/components/add-backup-page.tsx";
import { addSearchSchema } from "#/lib/place-routes.ts";

export const Route = createFileRoute("/backups/add")({
	validateSearch: (search) => addSearchSchema.parse(search),
	component: AddBackupRoute,
});

function AddBackupRoute() {
	const { service, restore } = Route.useSearch();
	return <AddBackupPage key={service ?? "pick"} service={service} restore={restore} />;
}

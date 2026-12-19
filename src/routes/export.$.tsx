import { createFileRoute, redirect } from "@tanstack/react-router";
import { listSyncTargets } from "#/lib/api.ts";
import { exportRedirect } from "#/lib/export-links.ts";

/** Every address the Export pages had, for links and habits from before they were split up. */
export const Route = createFileRoute("/export/$")({
	validateSearch: (search: Record<string, unknown>) => search,
	beforeLoad: async ({ params, search }) => {
		// Without the list, a folder's old address leads to the Backups page, which says what is wrong.
		const targets = await listSyncTargets().catch(() => []);
		throw redirect({ ...exportRedirect(params._splat ?? "", search, targets), replace: true });
	},
});

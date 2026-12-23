import { createFileRoute } from "@tanstack/react-router";
import { AddBackupPage } from "#/components/add-backup-page.tsx";
import { ComputerOnly } from "#/components/computer-only.tsx";
import { addSearchSchema } from "#/lib/place-routes.ts";
import { useSwapMotion } from "#/lib/use-swap-motion.ts";

export const Route = createFileRoute("/backups/add")({
	validateSearch: (search) => addSearchSchema.parse(search),
	component: AddBackupRoute,
});

function AddBackupRoute() {
	const { service, restore } = Route.useSearch();
	const step = service ?? "pick";
	const easeIn = useSwapMotion(step, "folds-in");
	return (
		<ComputerOnly work="backups">
			<AddBackupPage key={step} easeIn={easeIn} service={service} restore={restore} />
		</ComputerOnly>
	);
}

import { createFileRoute } from "@tanstack/react-router";
import { BackupsPage } from "#/components/backups.tsx";
import { ComputerOnly } from "#/components/computer-only.tsx";

export const Route = createFileRoute("/backups/")({ component: BackupsRoute });

function BackupsRoute() {
	return (
		<ComputerOnly work="backups">
			<BackupsPage />
		</ComputerOnly>
	);
}

import { createFileRoute } from "@tanstack/react-router";
import { ComputerOnly } from "#/components/computer-only.tsx";
import { PerformPage } from "#/components/perform/perform-page.tsx";

export const Route = createFileRoute("/perform")({ component: PerformRoute });

function PerformRoute() {
	return (
		<ComputerOnly work="perform">
			<PerformPage />
		</ComputerOnly>
	);
}

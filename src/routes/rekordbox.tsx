import { createFileRoute } from "@tanstack/react-router";
import { ComputerOnly } from "#/components/computer-only.tsx";
import { RekordboxPage } from "#/components/rekordbox-source.tsx";

export const Route = createFileRoute("/rekordbox")({ component: RekordboxRoute });

function RekordboxRoute() {
	return (
		<ComputerOnly work="rekordbox">
			<RekordboxPage />
		</ComputerOnly>
	);
}

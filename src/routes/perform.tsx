import { createFileRoute } from "@tanstack/react-router";
import { ComputerOnly } from "#/components/computer-only.tsx";
import { PerformPage } from "#/components/perform/perform-page.tsx";
import { performSearchSchema } from "#/lib/perform-browse.ts";

/** `?list=playlist:3` (or `smart:<id>`, `tag:<full name>`) shows that list's songs; none, the library's. */
export const Route = createFileRoute("/perform")({
	validateSearch: (search) => performSearchSchema.parse(search),
	component: PerformRoute,
});

function PerformRoute() {
	const { list = "library" } = Route.useSearch();
	return (
		<ComputerOnly work="perform">
			<PerformPage open={list} />
		</ComputerOnly>
	);
}

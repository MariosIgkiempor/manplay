import { createFileRoute } from "@tanstack/react-router";
import { HistoryPage } from "#/components/history-page.tsx";
import { type HistorySearch, historySearchSchema } from "#/lib/place-routes.ts";

export const Route = createFileRoute("/history")({
	validateSearch: (search: Record<string, unknown>): HistorySearch =>
		historySearchSchema.parse(search),
	component: HistoryRoute,
});

function HistoryRoute() {
	return <HistoryPage search={Route.useSearch()} />;
}

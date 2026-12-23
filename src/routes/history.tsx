import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { EditHistory, EditHistoryFilters, useNoEdits } from "#/components/edit-history.tsx";
import { ListBar } from "#/components/list-bar.tsx";
import { Page } from "#/components/page.tsx";
import { PhoneHistory } from "#/components/remote-library-history.tsx";
import { type HistorySearch, historySearchSchema } from "#/lib/place-routes.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

export const Route = createFileRoute("/history")({
	validateSearch: (search: Record<string, unknown>): HistorySearch =>
		historySearchSchema.parse(search),
	component: HistoryRoute,
});

function HistoryRoute() {
	return usePhoneLayout() ? <PhoneHistory /> : <HistoryPage />;
}

/**
 * Every edit to the library's data in the last 90 days, this device's and other devices':
 * what changed, from what to what, on which device and when. Narrowed to one device or one kind
 * of change.
 */
function HistoryPage() {
	const search = Route.useSearch();
	const noEdits = useNoEdits();
	const navigate = useNavigate({ from: "/history" });
	return (
		<Page title="History">
			{!noEdits && (
				<ListBar>
					<EditHistoryFilters
						value={search}
						onChange={(next) =>
							void navigate({ search: (prev) => ({ ...prev, ...next }), replace: true })
						}
					/>
				</ListBar>
			)}
			<EditHistory filter={search} />
		</Page>
	);
}

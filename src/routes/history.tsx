import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { EditHistory, EditHistoryFilters } from "#/components/edit-history.tsx";
import { Page } from "#/components/page.tsx";
import { PhoneHistory } from "#/components/remote-library-history.tsx";
import { KIND_LABELS } from "#/lib/library-history.ts";
import { useEditHistoryDevices } from "#/lib/queries.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

/** The page's filters, kept in its address so Back and a reload keep them. */
const historySearchSchema = z.object({
	device: z.string().min(1).optional().catch(undefined),
	kind: z
		.string()
		.refine((kind) => kind in KIND_LABELS)
		.optional()
		.catch(undefined),
});

export type HistorySearch = z.infer<typeof historySearchSchema>;

export const Route = createFileRoute("/history")({
	validateSearch: (search: Record<string, unknown>): HistorySearch =>
		historySearchSchema.parse(search),
	component: HistoryRoute,
});

function HistoryRoute() {
	const search = Route.useSearch();
	return usePhoneLayout() ? <PhoneHistory filter={search} /> : <HistoryPage />;
}

/**
 * Every edit to the shared library's data in the last 90 days, this device's and other devices':
 * what changed, from what to what, on which device and when. Narrowed to one device or one kind
 * of change.
 */
function HistoryPage() {
	const search = Route.useSearch();
	const navigate = useNavigate({ from: "/history" });
	const devices = useEditHistoryDevices().data ?? [];
	const total = devices.reduce((n, d) => n + d.edits, 0);
	return (
		<Page
			title="History"
			meta={total > 0 && <span>{total === 1 ? "1 edit" : `${total.toLocaleString()} edits`}</span>}
			actions={
				<EditHistoryFilters
					value={search}
					onChange={(next) =>
						void navigate({ search: (prev) => ({ ...prev, ...next }), replace: true })
					}
				/>
			}
		>
			<EditHistory filter={search} />
		</Page>
	);
}

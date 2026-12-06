import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { LibraryHistoryList } from "#/components/library-history-list.tsx";
import { Page } from "#/components/page.tsx";
import { Select } from "#/components/ui/select.tsx";
import { KIND_LABELS } from "#/lib/library-history.ts";
import { useEditHistoryDevices } from "#/lib/queries.ts";

const ALL = "all";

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
	component: HistoryPage,
});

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
	const set = (next: HistorySearch) =>
		void navigate({ search: (prev) => ({ ...prev, ...next }), replace: true });
	return (
		<Page
			title="History"
			meta={total > 0 && <span>{total === 1 ? "1 edit" : `${total.toLocaleString()} edits`}</span>}
			actions={
				<>
					<Select
						segment
						label="Device"
						value={search.device ?? ALL}
						options={[
							{ value: ALL, label: "All devices" },
							...devices.map((d) => ({
								value: d.device.id,
								label: d.device.here ? `${d.device.name} (this device)` : d.device.name,
								hint: `${d.edits.toLocaleString()} edits`,
							})),
						]}
						onChange={(device) => set({ device: device === ALL ? undefined : device })}
					/>
					<Select
						segment
						label="Kind of change"
						value={search.kind ?? ALL}
						options={[
							{ value: ALL, label: "Every change" },
							...Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label })),
						]}
						onChange={(kind) => set({ kind: kind === ALL ? undefined : kind })}
					/>
				</>
			}
		>
			<LibraryHistoryList
				filter={{
					...(search.device === undefined ? {} : { device: search.device }),
					...(search.kind === undefined ? {} : { kinds: [search.kind] }),
				}}
				layout="page"
				empty="No edits yet"
			/>
		</Page>
	);
}

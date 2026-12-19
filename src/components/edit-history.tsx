import { LibraryHistoryList } from "#/components/library-history-list.tsx";
import { Select } from "#/components/ui/select.tsx";
import { KIND_LABELS } from "#/lib/library-history.ts";
import { useEditHistoryDevices } from "#/lib/queries.ts";

const ALL = "all";

/** Which edits a history shows: one device's, one kind's; every one without. */
export interface EditFilter {
	device?: string | undefined;
	kind?: string | undefined;
}

/** Narrows the edits to one device or one kind of change. `onChange` gets only what changed. */
export function EditHistoryFilters({
	value,
	onChange,
}: {
	value: EditFilter;
	onChange: (next: EditFilter) => void;
}) {
	const devices = useEditHistoryDevices().data ?? [];
	return (
		<>
			<Select
				segment
				label="Device"
				value={value.device ?? ALL}
				options={[
					{ value: ALL, label: "All devices" },
					...devices.map((d) => ({
						value: d.device.id,
						label: d.device.here ? `${d.device.name} (this device)` : d.device.name,
						hint: `${d.edits.toLocaleString()} edits`,
					})),
				]}
				onChange={(device) => onChange({ device: device === ALL ? undefined : device })}
			/>
			<Select
				segment
				label="Kind of change"
				value={value.kind ?? ALL}
				options={[
					{ value: ALL, label: "Every change" },
					...Object.entries(KIND_LABELS).map(([kind, label]) => ({ value: kind, label })),
				]}
				onChange={(kind) => onChange({ kind: kind === ALL ? undefined : kind })}
			/>
		</>
	);
}

/** Every edit `filter` picks, by day. */
export function EditHistory({ filter }: { filter: EditFilter }) {
	const filtered = filter.device !== undefined || filter.kind !== undefined;
	return (
		<LibraryHistoryList
			filter={{
				...(filter.device === undefined ? {} : { device: filter.device }),
				...(filter.kind === undefined ? {} : { kinds: [filter.kind] }),
			}}
			layout="page"
			empty={filtered ? "No edits match" : "No edits yet"}
			filtered={filtered}
		/>
	);
}

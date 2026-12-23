import { EditDays, EditLog, EditMomentView } from "#/components/library-history-list.tsx";
import { ListBar } from "#/components/list-bar.tsx";
import { deviceLabel } from "#/lib/format.ts";
import { editMoments, KIND_LABELS } from "#/lib/library-history.ts";
import { useEditHistory, useEditHistoryDevices, useLibraryChanges } from "#/lib/queries.ts";

const ALL = "all";

/** Which edits a history shows: one device's, one kind's; every one without. */
export interface EditFilter {
	device?: string | undefined;
	kind?: string | undefined;
}

/** Whether there has been no edit at all, so there is nothing to narrow. */
export function useNoEdits(): boolean {
	return useEditHistoryDevices().data?.length === 0;
}

/** Narrows the edits to one device or one kind of change, in their bar. `onChange` gets only what changed. */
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
			<ListBar.Only
				label="Device"
				value={value.device ?? ALL}
				options={[
					{ value: ALL, label: "All devices" },
					...devices.map((d) => ({
						value: d.device.id,
						label: deviceLabel(d.device),
						hint: `${d.edits.toLocaleString()} edits`,
					})),
				]}
				onChange={(device) => onChange({ device: device === ALL ? undefined : device })}
			/>
			<ListBar.Only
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

/** Every edit `filter` picks, by day, each moment by song and item, each sync with its Undo. */
export function EditHistory({ filter }: { filter: EditFilter }) {
	const filtered = filter.device !== undefined || filter.kind !== undefined;
	const history = useEditHistory({
		...(filter.device === undefined ? {} : { device: filter.device }),
		...(filter.kind === undefined ? {} : { kinds: [filter.kind] }),
	});
	const syncs = useLibraryChanges().data ?? [];
	return (
		<EditLog
			history={history}
			empty={filtered ? "No edits match" : "No edits yet"}
			filtered={filtered}
		>
			{(entries) => {
				// Undo takes back a whole sync, so it is offered only where all of its edits show.
				const cutOff = history.hasNextPage ? entries.at(-1)?.batch : null;
				return (
					<EditDays moments={editMoments(entries)}>
						{(moment) => (
							<EditMomentView
								key={moment.key}
								moment={moment}
								sync={
									filtered || moment.batch === null || moment.batch === cutOff
										? undefined
										: syncs.find((sync) => sync.id === moment.batch)
								}
							/>
						)}
					</EditDays>
				);
			}}
		</EditLog>
	);
}

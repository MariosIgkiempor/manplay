import { EditBlocks, EditLog, EditMoment } from "#/components/library-history-list.tsx";
import { EventsPlaceholder, Loaded } from "#/components/loaded.tsx";
import { LoadingLine } from "#/components/page.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Select } from "#/components/ui/select.tsx";
import { deviceLabel } from "#/lib/format.ts";
import { groupEdits, KIND_LABELS } from "#/lib/library-history.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useEditHistory, useEditHistoryDevices } from "#/lib/queries.ts";
import { groupByDay } from "#/lib/timeline.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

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
						label: deviceLabel(d.device),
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

/** Every edit `filter` picks, by day, each moment by song and tag. */
export function EditHistory({ filter }: { filter: EditFilter }) {
	const filtered = filter.device !== undefined || filter.kind !== undefined;
	const history = useEditHistory({
		...(filter.device === undefined ? {} : { device: filter.device }),
		...(filter.kind === undefined ? {} : { kinds: [filter.kind] }),
	});
	const phone = usePhoneLayout();
	return (
		<EditLog
			history={history}
			empty={filtered ? "No edits match" : "No edits yet"}
			filtered={filtered}
			reading={
				phone ? (
					<Loaded queries={[history]} what="the history" phonePlaceholder={<EventsPlaceholder />}>
						{() => null}
					</Loaded>
				) : (
					<LoadingLine className={cn(PAGE_SIDES, "py-3")}>Reading the history…</LoadingLine>
				)
			}
		>
			{(entries) =>
				groupByDay(groupEdits(entries), (group) => group.at).map((day) => (
					<Timeline.Day key={day.key} label={day.label}>
						{day.items.map((group) => (
							<EditMoment key={group.key} group={group} className={PAGE_SIDES}>
								<EditBlocks entries={group.entries} />
							</EditMoment>
						))}
					</Timeline.Day>
				))
			}
		</EditLog>
	);
}

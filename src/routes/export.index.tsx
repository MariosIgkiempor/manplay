import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { CircleCheck, CloudUpload, Download, Plus, Rows3, Settings2 } from "lucide-react";
import { useState } from "react";
import { Destinations } from "#/components/destinations.tsx";
import { HeaderMenu } from "#/components/header-menu.tsx";
import { HistoryList } from "#/components/history-list.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { EmptyState, Page } from "#/components/page.tsx";
import { type OverviewTab, OverviewTabs, PlaceSettingsGroup } from "#/components/place-page.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { SyncButton } from "#/components/sync-flow.tsx";
import { DestinationSettings } from "#/components/target-page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useSyncActions } from "#/context/sync-actions-context.ts";
import { useSyncProgress } from "#/context/sync-progress-context.ts";
import { type SyncTarget, targetShortName } from "#/lib/api.ts";
import { syncedByHand } from "#/lib/destination-role.ts";
import { syncEntries } from "#/lib/history.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SECTIONS } from "#/lib/page-layout.ts";
import { useSyncHistory, useSyncTargets, useTracks } from "#/lib/queries.ts";

export const Route = createFileRoute("/export/")({ component: ExportPage });

/**
 * How many songs wait for a sync the user starts, as an icon beside the title; nothing until it
 * is known. Backups catch up on their own and say so themselves.
 */
function ExportMeta() {
	const targets = useSyncTargets().data;
	const tracks = useTracks().data;
	const [library] = syncedByHand(targets ?? []);
	if (library === undefined || tracks === undefined) {
		return null;
	}
	const pending = Math.max(0, tracks.length - library.syncedTracks);
	return pending === 0 ? (
		<StatusIcon
			icon={<CircleCheck />}
			tone="success"
			label="Everything synced"
			detail={`Every song is on ${targetShortName(library)}.`}
		/>
	) : (
		<StatusIcon
			icon={<CloudUpload />}
			value={pending.toLocaleString()}
			label={`${pending.toLocaleString()} ${pending === 1 ? "song" : "songs"} to sync`}
			detail={`Not yet on ${targetShortName(library)}.`}
		/>
	);
}

function ExportPage() {
	const [tab, setTab] = useState<OverviewTab>("list");
	const progress = useSyncProgress();
	const { start } = useSyncActions();
	const targets = useSyncTargets();
	const targetCount = syncedByHand(targets.data ?? []).length;
	const destinationCount = targets.data?.length;
	const busy = progress.size > 0;

	return (
		<Page
			title="Export"
			meta={<ExportMeta />}
			actions={
				<>
					<SyncButton disabled={busy || targetCount === 0} label="Sync all" />
					<HeaderMenu
						entries={[
							{
								label: "Only bring into your library…",
								icon: <Download />,
								onSelect: () => start("pull"),
								disabled: busy || targetCount === 0,
							},
							{
								label: "Only send to destinations…",
								icon: <CloudUpload />,
								onSelect: () => start("push"),
								disabled: busy || targetCount === 0,
							},
						]}
					/>
				</>
			}
			tabs={
				<OverviewTabs
					tab={tab}
					onChange={setTab}
					list={{ label: "Destinations", icon: <Rows3 />, count: destinationCount }}
				/>
			}
		>
			{tab === "list" && <Destinations />}
			{tab === "history" && <ExportHistory />}
			{tab === "settings" && <ExportSettings />}
		</Page>
	);
}

/** Every sync, newest first, each run marked with where it went. */
function ExportHistory() {
	const syncs = useSyncHistory();
	return (
		<Loaded queries={[syncs]} what="the sync history">
			{(runs) => <HistoryList marked entries={syncEntries(runs)} empty="Nothing synced yet" />}
		</Loaded>
	);
}

/** Every destination's settings, one after the other. */
function ExportSettings() {
	const targets = useSyncTargets();
	// A destination added or removed slides the others' settings into their new places.
	const moveGroups = useListMotion();
	return (
		<Loaded queries={[targets]} what="destinations">
			{(list) => <SettingsGroups targets={list} moveGroups={moveGroups} />}
		</Loaded>
	);
}

/** The settings of each destination once they are read; the way to add one when there are none. */
function SettingsGroups({
	targets,
	moveGroups,
}: {
	targets: readonly SyncTarget[];
	moveGroups: (list: HTMLElement | null) => (() => void) | undefined;
}) {
	const navigate = useNavigate();
	if (targets.length === 0) {
		return (
			<EmptyState
				icon={<Settings2 />}
				title="No destinations to set up"
				action={
					<Button size="sm" onClick={() => void navigate({ to: "/export/add", search: {} })}>
						<Plus /> Add destination
					</Button>
				}
			>
				Each destination's settings show here once it is added.
			</EmptyState>
		);
	}
	return (
		<div ref={moveGroups} className={PAGE_SECTIONS}>
			{targets.map((t) => (
				<PlaceSettingsGroup
					key={t.id}
					brand={t.service.kind === "r2" ? "cloudflare" : "tailscale"}
					title={targetShortName(t)}
					detail={`${t.machine}: ${t.path.join(" / ") || "bucket root"}`}
					onOpen={() => void navigate({ to: "/export/$targetId", params: { targetId: t.id } })}
				>
					<DestinationSettings target={t} />
				</PlaceSettingsGroup>
			))}
		</div>
	);
}

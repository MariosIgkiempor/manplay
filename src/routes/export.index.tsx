import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { CircleCheck, CloudUpload, Download, Plus, Rows3, Settings2 } from "lucide-react";
import { useState } from "react";
import { Destinations } from "#/components/destinations.tsx";
import { HeaderMenu } from "#/components/header-menu.tsx";
import { HistoryList } from "#/components/history-list.tsx";
import { EmptyState, Page } from "#/components/page.tsx";
import { type OverviewTab, OverviewTabs, PlaceSettingsGroup } from "#/components/place-page.tsx";
import { RekordboxSourceSettings } from "#/components/rekordbox-source.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { SyncButton } from "#/components/sync-flow.tsx";
import { DestinationSettings } from "#/components/target-page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { DriveSettings } from "#/components/usb-drives.tsx";
import { useSyncActions } from "#/context/sync-actions-context.ts";
import { useSyncProgress } from "#/context/sync-progress-context.ts";
import { isR2, targetShortName } from "#/lib/api.ts";
import { useDestinationCount } from "#/lib/destination-count.ts";
import { activityEntries, mergedHistory, syncEntries } from "#/lib/history.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SECTIONS } from "#/lib/page-layout.ts";
import { useActivity, useSyncHistory, useSyncTargets, useTracks } from "#/lib/queries.ts";
import { useRekordbox } from "#/lib/use-rekordbox.ts";
import { useUsbDrives } from "#/lib/use-usb.ts";

export const Route = createFileRoute("/export/")({ component: ExportPage });

/** How many songs wait for a sync, as an icon beside the title; nothing until it is known. */
function ExportMeta() {
	const targets = useSyncTargets().data;
	const tracks = useTracks().data;
	if (targets === undefined || tracks === undefined || targets.length === 0) {
		return null;
	}
	const pending = tracks.filter((t) => t.syncedCount < targets.length).length;
	return pending === 0 ? (
		<StatusIcon
			icon={<CircleCheck />}
			tone="success"
			label="Everything synced"
			detail="Every song is on every sync destination."
		/>
	) : (
		<StatusIcon
			icon={<CloudUpload />}
			value={pending.toLocaleString()}
			label={`${pending.toLocaleString()} ${pending === 1 ? "song" : "songs"} to sync`}
			detail="Not yet on every sync destination."
		/>
	);
}

function ExportPage() {
	const [tab, setTab] = useState<OverviewTab>("list");
	const progress = useSyncProgress();
	const { start } = useSyncActions();
	const targets = useSyncTargets();
	const targetCount = targets.data?.length ?? 0;
	const destinationCount = useDestinationCount();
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

/** Every sync and rekordbox export, newest first, each run marked with where it went. */
function ExportHistory() {
	const syncs = useSyncHistory();
	const rekordbox = useActivity("rekordbox");
	return (
		<HistoryList
			marked
			entries={mergedHistory(
				syncEntries(syncs.data ?? []),
				activityEntries(rekordbox.data ?? [], "rekordbox"),
			)}
			empty="Nothing exported yet"
		/>
	);
}

/** Every destination's settings, one after the other: synced folders, the rekordbox file, drives. */
function ExportSettings() {
	const navigate = useNavigate();
	const targets = useSyncTargets().data ?? [];
	const rekordbox = useRekordbox().status.data;
	const drives = useUsbDrives().data ?? [];
	// A destination added or removed slides the others' settings into their new places.
	const moveGroups = useListMotion();
	if (targets.length === 0 && !rekordbox?.path && drives.length === 0) {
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
					brand={isR2(t) ? "cloudflare" : "tailscale"}
					title={targetShortName(t)}
					detail={`${t.machine}: ${t.path.join(" / ") || "bucket root"}`}
					onOpen={() => void navigate({ to: "/export/$targetId", params: { targetId: t.id } })}
				>
					<DestinationSettings target={t} />
				</PlaceSettingsGroup>
			))}
			{rekordbox?.path && (
				<PlaceSettingsGroup
					brand="rekordbox"
					title="rekordbox XML"
					detail={rekordbox.path}
					onOpen={() => void navigate({ to: "/export/rekordbox" })}
				>
					<RekordboxSourceSettings />
				</PlaceSettingsGroup>
			)}
			{drives.map((d) => (
				<PlaceSettingsGroup
					key={d.mount}
					brand="usb"
					title={d.name}
					detail={d.mount}
					onOpen={() => void navigate({ to: "/export/usb", search: { mount: d.mount } })}
				>
					<DriveSettings drive={d} />
				</PlaceSettingsGroup>
			))}
		</div>
	);
}

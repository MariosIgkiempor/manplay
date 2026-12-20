import { Copy, FolderOpen, History, Settings2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { DestinationHeader } from "#/components/destination-header.tsx";
import { HeaderMenu } from "#/components/header-menu.tsx";
import { HistoryList } from "#/components/history-list.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { MutationErrors } from "#/components/path-setting.tsx";
import { Readout, ReadoutFigure } from "#/components/readout.tsx";
import { RekordboxExportButton } from "#/components/rekordbox-view.tsx";
import { FieldRow, Group, Screen } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { UiPath } from "#/components/ui/facts.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import type { RekordboxStatus } from "#/lib/api.ts";
import { shortAgo, timeAgo } from "#/lib/format.ts";
import { activityEntries } from "#/lib/history.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useActivity } from "#/lib/queries.ts";
import { useRekordbox } from "#/lib/use-rekordbox.ts";
import { cn } from "#/lib/utils.ts";

/** The setup, each step as where to go in rekordbox and what to do there. */
const STEPS = [
	{
		said: "In rekordbox open Settings → Advanced → Database, and under “rekordbox xml” click Browse and choose the file above.",
		path: ["Settings", "Advanced", "Database", "rekordbox xml"],
		action: "Browse → the file above",
	},
	{
		said: "In Settings → View → Layout, tick “rekordbox xml” so it appears in the left-hand tree.",
		path: ["Settings", "View", "Layout"],
		action: "Tick “rekordbox xml”",
	},
	{
		said: "Open “rekordbox xml” → “dubpl8” in the tree, right-click a playlist and choose Import Playlist.",
		path: ["rekordbox xml", "dubpl8"],
		action: "Right-click a playlist → Import Playlist",
	},
] as const;

function Setup() {
	return (
		<Group title="Setup in rekordbox">
			<ol>
				{STEPS.map((step, i) => (
					<li
						key={step.said}
						aria-label={step.said}
						data-hint={step.said}
						className={cn(
							PAGE_SIDES,
							"flex items-baseline gap-3 border-hairline border-b py-3 text-sm last:border-b-0",
						)}
					>
						<span className="shrink-0 font-mono text-muted-foreground text-xs tabular-nums">
							{i + 1}
						</span>
						<span className="flex flex-wrap items-center gap-1.5">
							<UiPath parts={step.path} />
							<span className="text-muted-foreground text-xs">{step.action}</span>
						</span>
					</li>
				))}
			</ol>
			<p className={cn(PAGE_SIDES, "py-3 text-muted-foreground text-xs")}>
				After changing a playlist, export and import it again.
			</p>
		</Group>
	);
}

type Tab = "history" | "settings";

function RekordboxSettings({
	path,
	chooseButton,
	onStop,
	stopping,
}: {
	path: string | null;
	chooseButton: ReactNode;
	onStop: () => void;
	stopping: boolean;
}) {
	return (
		<>
			<Group title="File" titleHidden>
				<FieldRow label="File location" description={path} align="center">
					{chooseButton}
				</FieldRow>
				{path !== null && (
					<FieldRow label="Stop exporting" description="The file stays where it is." align="center">
						<Button
							size="sm"
							variant="outline"
							className="border-destructive/40 text-destructive hover:bg-destructive/10"
							onClick={onStop}
							disabled={stopping}
						>
							Remove
						</Button>
					</FieldRow>
				)}
			</Group>
			<Setup />
		</>
	);
}

/** What went wrong with the file or the last choice, at the top of the well. */
function TopErrors({
	error,
	mutations,
}: {
	error: string | null | undefined;
	mutations: readonly { isError: boolean; error: unknown; submittedAt: number }[];
}) {
	if (!(error || mutations.some((m) => m.isError))) {
		return null;
	}
	return (
		<div className={cn(PAGE_SIDES, "space-y-2 py-3")}>
			{error && <ErrorLine>{error}</ErrorLine>}
			<MutationErrors mutations={mutations} />
		</div>
	);
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** The History tab's figures: what the file holds, and how long since it was written. */
function FileReadout({ status }: { status: RekordboxStatus }) {
	return (
		<Readout label="The rekordbox file in figures">
			<ReadoutFigure value={status.tracks.toLocaleString()} label="songs in the file" />
			<ReadoutFigure value={status.playlists.toLocaleString()} label="playlists" />
			{status.exportedAt === null ? (
				<ReadoutFigure value="–" label="not exported yet" />
			) : (
				<ReadoutFigure
					value={shortAgo(status.exportedAt)}
					label="since the last export"
					hint={`Exported ${timeAgo(status.exportedAt)}`}
				/>
			)}
		</Readout>
	);
}

/** Every export to the rekordbox file, newest first. */
function RekordboxHistory() {
	const history = useActivity("rekordbox");
	return (
		<Loaded queries={[history]} what="the rekordbox history">
			{(runs) => (
				<HistoryList entries={activityEntries(runs, "rekordbox")} empty="Not exported yet" />
			)}
		</Loaded>
	);
}

/**
 * The page's tab. It opens on Settings while no file is chosen, where it is set up, and stays
 * there once one is, so the setup steps are still in view.
 */
function usePageTab(status: RekordboxStatus | undefined): [Tab, (tab: Tab) => void] {
	const [settled, setTab] = useState<Tab | null>(null);
	if (settled === null && status !== undefined) {
		setTab(status.path === null ? "settings" : "history");
	}
	return [settled ?? "history", setTab];
}

/**
 * The rekordbox XML file, laid out like a USB drive: header, then History and Settings. Before a
 * file is chosen it opens on Settings, where it is set up.
 */
export function RekordboxPage() {
	const { status, choose, stop } = useRekordbox();
	const [tab, setTab] = usePageTab(status.data);
	const [copied, setCopied] = useState(false);
	const data = status.data;
	const path = data?.path ?? null;

	const copy = async (text: string) => {
		try {
			await navigator.clipboard.writeText(text);
			setCopied(true);
			setTimeout(() => setCopied(false), 1500);
		} catch {
			// Clipboard access can be denied; the path is also visible on screen.
		}
	};

	const chooseButton = (
		<Button
			size="sm"
			variant={path === null ? "default" : "outline"}
			onClick={() => choose.mutate()}
			disabled={choose.isPending}
		>
			<FolderOpen /> {path === null ? "Choose location…" : "Change…"}
		</Button>
	);

	return (
		<Screen
			header={
				<DestinationHeader
					section="gear"
					place="rekordbox"
					record="gear"
					brand="rekordbox"
					title={path === null ? "rekordbox" : fileName(path)}
					titleHint={path ?? undefined}
					actions={
						// No Choose location before it is known that no file is chosen.
						data &&
						(path === null ? (
							chooseButton
						) : (
							<>
								<RekordboxExportButton size="sm" label="Export…" />
								<HeaderMenu
									size="sm"
									entries={[
										{
											label: copied ? "Copied" : "Copy path",
											icon: <Copy />,
											onSelect: () => void copy(path),
										},
									]}
								/>
							</>
						))
					}
					tabs={
						<Segmented
							ruled={false}
							value={tab}
							onChange={setTab}
							label="rekordbox view"
							items={[
								{ value: "history", label: "History", icon: <History /> },
								{ value: "settings", label: "Settings", icon: <Settings2 /> },
							]}
						/>
					}
				/>
			}
		>
			<TopErrors error={data?.error} mutations={[choose, stop]} />
			{tab === "history" && data?.path && <FileReadout status={data} />}
			{tab === "history" ? (
				<RekordboxHistory />
			) : (
				<Loaded queries={[status]} what="the rekordbox file">
					{() => (
						<RekordboxSettings
							path={path}
							chooseButton={chooseButton}
							onStop={() => stop.mutate()}
							stopping={stop.isPending}
						/>
					)}
				</Loaded>
			)}
		</Screen>
	);
}

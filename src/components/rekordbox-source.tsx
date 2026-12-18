import { useNavigate } from "@tanstack/react-router";
import { Copy, FolderOpen, History, Settings2, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { DestinationHeader, SettingLabel } from "#/components/destination-header.tsx";
import { Framed } from "#/components/frame.tsx";
import { HeaderMenu } from "#/components/header-menu.tsx";
import { HistoryList } from "#/components/history-list.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { MutationErrors } from "#/components/path-setting.tsx";
import { PlaceFrame } from "#/components/place-page.tsx";
import { RekordboxExportButton } from "#/components/rekordbox-view.tsx";
import { SettingRow, SettingRows } from "#/components/setting-row.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Fact, Facts, UiPath } from "#/components/ui/facts.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import type { RekordboxStatus } from "#/lib/api.ts";
import { timeAgo } from "#/lib/format.ts";
import { activityEntries } from "#/lib/history.ts";
import { WELL } from "#/lib/page-layout.ts";
import { useActivity } from "#/lib/queries.ts";
import { useRekordbox } from "#/lib/use-rekordbox.ts";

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
		said: "Open “rekordbox xml” → “manplay” in the tree, right-click a playlist and choose Import Playlist.",
		path: ["rekordbox xml", "manplay"],
		action: "Right-click a playlist → Import Playlist",
	},
] as const;

function Setup() {
	return (
		<Framed>
			<details className={`${WELL} p-3 text-sm`}>
				<summary className="cursor-pointer font-medium">One-time setup in rekordbox</summary>
				<ol className="mt-3 list-decimal space-y-2 pl-5">
					{STEPS.map((step) => (
						<li key={step.said} aria-label={step.said} data-hint={step.said}>
							<span className="flex flex-wrap items-center gap-1.5">
								<UiPath parts={step.path} />
								<span className="text-muted-foreground text-xs">{step.action}</span>
							</span>
						</li>
					))}
				</ol>
				<Facts
					label="After changing a playlist, export again and re-import it in rekordbox."
					className="mt-3"
				>
					<Fact tone="changed">Playlist changed? Export, then re-import</Fact>
				</Facts>
			</details>
		</Framed>
	);
}

type Tab = "history" | "settings";

/** What the file holds and when it was written. */
function FileFigures({ status }: { status: RekordboxStatus | undefined }) {
	// Nothing until the file's state is read.
	if (status === undefined) {
		return null;
	}
	if (!status.path) {
		return <span>No file chosen yet</span>;
	}
	return (
		<>
			<span>
				{plural(status.tracks, "track")} in {plural(status.playlists, "playlist")}
			</span>
			<span>
				{status.exportedAt ? `Exported ${timeAgo(status.exportedAt)}` : "Not exported yet"}
			</span>
		</>
	);
}

/** The rekordbox file's settings on their own, for the Export page's Settings of every destination. */
export function RekordboxSourceSettings() {
	const { status, choose, stop } = useRekordbox();
	const path = status.data?.path ?? null;
	return (
		<>
			<RekordboxSettings
				path={path}
				chooseButton={
					<Button
						size="sm"
						variant="outline"
						onClick={() => choose.mutate()}
						disabled={choose.isPending}
					>
						<FolderOpen /> {path === null ? "Choose location…" : "Change…"}
					</Button>
				}
				onStop={() => stop.mutate()}
				stopping={stop.isPending}
			/>
			<MutationErrors mutations={[choose, stop]} />
		</>
	);
}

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
		<div className="space-y-3">
			<SettingRows title="File">
				<SettingRow
					label={
						<SettingLabel
							icon={<FolderOpen />}
							title="File location"
							hint={path ?? "Nothing is written until you choose where and export."}
						/>
					}
				>
					{chooseButton}
				</SettingRow>
				{path !== null && (
					<SettingRow
						label={
							<SettingLabel
								icon={<Trash2 className="text-destructive" />}
								title="Stop exporting"
								hint={
									<Facts label="manplay stops writing the file. The file stays where it is.">
										<Fact tone="lost">Updates</Fact>
										<Fact tone="kept">The file</Fact>
									</Facts>
								}
							/>
						}
					>
						<Button
							size="sm"
							variant="outline"
							className="border-destructive/40 text-destructive hover:bg-destructive/10"
							onClick={onStop}
							disabled={stopping}
						>
							Remove
						</Button>
					</SettingRow>
				)}
			</SettingRows>
			<Setup />
		</div>
	);
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const plural = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`;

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

/** The rekordbox XML destination, laid out like a USB drive: header, then History and Settings. */
export function RekordboxPage() {
	const { status, choose, stop } = useRekordbox();
	const navigate = useNavigate();
	const [tab, setTab] = useState<Tab>("history");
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
		<PlaceFrame
			header={
				<DestinationHeader
					section="export"
					place="rekordbox"
					brand="rekordbox"
					title={path === null ? "rekordbox" : fileName(path)}
					titleHint={path ?? undefined}
					meta={<FileFigures status={data} />}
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
			{data?.error && <ErrorLine>{data.error}</ErrorLine>}
			<MutationErrors mutations={[choose, stop]} />
			{tab === "history" ? (
				<RekordboxHistory />
			) : (
				<Loaded queries={[status]} what="the rekordbox file">
					{() => (
						<RekordboxSettings
							path={path}
							chooseButton={chooseButton}
							onStop={() =>
								stop.mutate(undefined, { onSuccess: () => void navigate({ to: "/export" }) })
							}
							stopping={stop.isPending}
						/>
					)}
				</Loaded>
			)}
		</PlaceFrame>
	);
}

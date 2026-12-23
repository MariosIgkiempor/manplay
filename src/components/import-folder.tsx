import { useNavigate } from "@tanstack/react-router";
import { Download, Eye, FolderOpen, Power, RefreshCw, RotateCcw } from "lucide-react";
import { HistoryList } from "#/components/history-list.tsx";
import { ImportView } from "#/components/import-view.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { PageErrors } from "#/components/mutation-errors.tsx";
import { PlaceGone, PlacePage } from "#/components/place-page.tsx";
import { OffBadge, PlaceRow } from "#/components/place-row.tsx";
import { FieldRow, Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { BeatLoader } from "#/components/vinyl/states.tsx";
import { type ImportFolder, type ImportFolderId, importActivitySource } from "#/lib/api.ts";
import { activityEntries } from "#/lib/history.ts";
import { folderBrand, folderName, importPlace } from "#/lib/import-folders.ts";
import { countNew } from "#/lib/import-state.ts";
import { useActivity } from "#/lib/queries.ts";
import {
	useImport,
	useImportFolders,
	useImportNewCount,
	useRemoveImportFolder,
	useUpdateImportFolder,
} from "#/lib/use-import.ts";
import { usePlaceTab } from "#/lib/use-place-tab.ts";

/** How a folder's songs come in, in a few words. */
function howLine(f: ImportFolder): string {
	const parts = [
		f.autoImport ? "Imports new songs automatically" : "You pick what to import",
		f.convertAac && "AAC converted to MP3",
	];
	return parts.filter(Boolean).join(" · ");
}

/** What the last scan found, as a figure for the page's header. */
function newFigure(s: ReturnType<typeof useImport>): string {
	if (s.find.isPending) {
		return "Scanning…";
	}
	return s.scan === null ? "Not scanned yet" : `${countNew(s.scan).toLocaleString()} new`;
}

/** An import folder as a row of the Import page: what it is, what the last scan found. */
export function ImportFolderRow({ folder }: { folder: ImportFolder }) {
	const navigate = useNavigate();
	const update = useUpdateImportFolder();
	const found = useImportNewCount(folder);
	const open = () => void navigate({ to: "/import/$folderId", params: { folderId: folder.id } });
	return (
		<PlaceRow
			brand={folderBrand(folder.path)}
			name={folderName(folder.path)}
			badge={!folder.enabled && <OffBadge />}
			where={folder.path}
			whereTitle={folder.path}
			status={
				<span className="flex gap-3">
					<span className="w-14 shrink-0 tabular-nums">
						{folder.enabled && found !== null ? `${found.toLocaleString()} new` : ""}
					</span>
					<span className="min-w-0">{folder.enabled ? howLine(folder) : "Off"}</span>
				</span>
			}
			action={
				<Button size="sm" variant="outline" onClick={open}>
					Open
				</Button>
			}
			open={open}
			menu={[
				{
					label: folder.enabled ? "Turn off" : "Turn on",
					icon: <Power />,
					onSelect: () => update.mutate({ ...folder, enabled: !folder.enabled }),
				},
			]}
		/>
	);
}

/** One import folder's page: header, then Import, History and Settings. */
export function ImportFolderPage({ id }: { id: ImportFolderId }) {
	const folders = useImportFolders();
	const folder = folders.data?.find((f) => f.id === id);
	const update = useUpdateImportFolder();
	const s = useImport(folder);
	const history = useActivity(importActivitySource(id));
	const [tab, setTab] = usePlaceTab(["import", "history", "settings"]);
	if (!folder) {
		return (
			<PlaceGone
				section="import"
				what="import folders"
				read={folders}
				icon={<FolderOpen />}
				title="Folder removed"
			/>
		);
	}
	const canScan = folder.enabled && s.hasRoot && s.folder !== null && !s.find.isPending;
	return (
		<PlacePage label="Page view" tab={tab} onTab={setTab} enabled={folder.enabled}>
			<PlacePage.Header
				place={{ section: "import", key: `import:${id}`, brand: folderBrand(folder.path) }}
				record="cut"
				title={folderName(folder.path)}
				titleHint={folder.path}
				meta={<span>{folder.enabled ? newFigure(s) : "Off"}</span>}
				action={{
					label: "Rescan",
					icon: s.find.isPending ? <BeatLoader /> : <RefreshCw />,
					hint: "Rescan (only files that changed)",
					disabled: !canScan,
					onSelect: () => s.rescan(false),
				}}
				menu={[
					{
						label: "Full rescan",
						icon: <RotateCcw />,
						hint: "Full rescan: read every file again",
						disabled: !canScan,
						onSelect: () => s.rescan(true),
					},
					"separator",
					{
						label: "Watching",
						icon: <Eye />,
						checked: folder.enabled,
						hint: "Off: dubpl8 stops looking in this folder. Nothing is removed.",
						onSelect: () => update.mutate({ ...folder, enabled: !folder.enabled }),
					},
				]}
			/>
			<PageErrors of={[update]} />
			<PlacePage.Tab name="import" label="Import" icon={<Download />}>
				<ImportView s={s} />
			</PlacePage.Tab>
			<PlacePage.History>
				<Loaded queries={[history]} what="this folder's history">
					{(runs) => (
						<HistoryList
							entries={activityEntries(runs, "import", importPlace(folder.path))}
							empty="Nothing imported yet"
						/>
					)}
				</Loaded>
			</PlacePage.History>
			<PlacePage.Settings>
				<Group title="Folder" titleHidden>
					<ImportFolderSettings folder={folder} />
				</Group>
			</PlacePage.Settings>
		</PlacePage>
	);
}

/**
 * How one folder's songs come in, and removing it, as rows of a group: the folder's page puts
 * them under "Folder", the Import page under the folder's own name.
 */
export function ImportFolderSettings({ folder }: { folder: ImportFolder }) {
	const navigate = useNavigate();
	const update = useUpdateImportFolder();
	const remove = useRemoveImportFolder();
	const set = (change: Partial<ImportFolder>) => update.mutate({ ...folder, ...change });
	return (
		<>
			<FieldRow label="Location" description={folder.path} />
			<FieldRow label="Import new songs automatically" align="center">
				<Switch
					checked={folder.autoImport}
					onChange={(autoImport) => set({ autoImport })}
					label="Import new songs automatically"
				/>
			</FieldRow>
			<FieldRow label="Convert AAC to MP3" align="center">
				<Switch
					checked={folder.convertAac}
					onChange={(convertAac) => set({ convertAac })}
					label="Convert AAC to MP3"
				/>
			</FieldRow>
			<FieldRow label="Stop importing from here" align="center">
				<ConfirmButton
					size="sm"
					variant="outline"
					className="text-destructive"
					disabled={remove.isPending}
					destructive
					confirmLabel={`Stop importing from ${folderName(folder.path)}`}
					consequence={
						<Facts label="The folder, imported songs and history stay.">
							<Fact tone="kept">Folder's files</Fact>
							<Fact tone="kept">Imported songs</Fact>
							<Fact tone="kept">History</Fact>
						</Facts>
					}
					onConfirm={() =>
						remove.mutate(folder.id, {
							onSuccess: () => void navigate({ to: "/import" }),
						})
					}
				>
					Remove
				</ConfirmButton>
			</FieldRow>
			<PageErrors of={[update, remove]} />
		</>
	);
}

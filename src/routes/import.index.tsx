import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Download, FolderPlus, PowerOff, Rows3, Settings2 } from "lucide-react";
import { useState } from "react";
import { ComputerOnly } from "#/components/computer-only.tsx";
import { HistoryList } from "#/components/history-list.tsx";
import { ImportFolderRow, ImportFolderSettings } from "#/components/import-folder.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine, Page } from "#/components/page.tsx";
import { type OverviewTab, OverviewTabs, PlaceSettingsGroup } from "#/components/place-page.tsx";
import { FieldRow, Group } from "#/components/screen.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { type ImportFolder, importActivitySource } from "#/lib/api.ts";
import { activityEntries, mergedHistory } from "#/lib/history.ts";
import { folderBrand, folderName } from "#/lib/import-folders.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useActivities, useServices } from "#/lib/queries.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { useAddImportFolder, useImportFolders, useUpdateImportFolder } from "#/lib/use-import.ts";
import { cn } from "#/lib/utils.ts";

export const Route = createFileRoute("/import/")({ component: ImportRoute });

function ImportRoute() {
	return (
		<ComputerOnly work="import">
			<ImportPage />
		</ComputerOnly>
	);
}

/**
 * Every folder music is imported from, like the Export page's destinations, with what all of
 * them imported and all their settings in the other tabs; each folder's page has its import.
 */
function ImportPage() {
	const [tab, setTab] = useState<OverviewTab>("list");
	const read = useImportFolders();
	const on = read.data?.filter((f) => f.enabled).length;
	const add = useAddImportFolder();
	const navigate = useNavigate();
	// A folder added or removed slides the others into their new places.
	const moveFolders = useListMotion();
	// The page's one way forward while it is empty; a quieter button once folders are listed.
	const addButton = (variant: "default" | "outline") => (
		<Button
			size="sm"
			variant={variant}
			disabled={add.isPending}
			{...tourTarget("import-add-folder")}
			onClick={() =>
				add.mutate(undefined, {
					onSuccess: (f) =>
						f && void navigate({ to: "/import/$folderId", params: { folderId: f.id } }),
				})
			}
		>
			<FolderPlus /> Add folder
		</Button>
	);
	return (
		<Page
			title="Import"
			record="cut"
			meta={
				// Nothing until the folders are read.
				read.data &&
				on !== undefined &&
				on < read.data.length && (
					<StatusIcon
						icon={<PowerOff />}
						value={read.data.length - on}
						label={`${read.data.length - on} of ${read.data.length} folders off`}
						detail="New music in them is not imported."
					/>
				)
			}
			tabs={
				<OverviewTabs
					tab={tab}
					onChange={setTab}
					list={{ label: "Folders", icon: <Rows3 />, count: read.data?.length }}
				/>
			}
		>
			{add.isError && <ErrorLine className={cn(PAGE_SIDES, "py-3")}>{String(add.error)}</ErrorLine>}
			<Loaded
				queries={[read]}
				what="import folders"
				placeholder={
					tab === "list" ? (
						<Group title="Folders" action={addButton("outline")}>
							<ListPlaceholder />
						</Group>
					) : undefined
				}
			>
				{(folders) => (
					<>
						{tab === "list" &&
							(folders.length === 0 ? (
								<EmptyState
									icon={<Download />}
									title="No import folders yet"
									action={addButton("default")}
								>
									Folders where new music lands, such as Downloads or iTunes Media.
								</EmptyState>
							) : (
								<div ref={moveFolders}>
									<Group title="Folders" action={addButton("outline")}>
										{folders.map((f) => (
											<ImportFolderRow key={f.id} folder={f} />
										))}
									</Group>
								</div>
							))}
						{tab === "history" && <ImportHistory folders={folders} />}
						{tab === "settings" && <ImportSettings folders={folders} />}
					</>
				)}
			</Loaded>
		</Page>
	);
}

/** What every folder imported, newest first; each run says which folder it came from. */
function ImportHistory({ folders }: { folders: readonly ImportFolder[] }) {
	const runs = useActivities(folders.map((f) => importActivitySource(f.id)));
	return (
		<Loaded queries={runs} what="the import history">
			{(...each) => (
				<HistoryList
					marked
					entries={mergedHistory(
						...folders.map((f, i) =>
							activityEntries(each[i] ?? [], "import").map((e) => ({
								...e,
								title: `${folderName(f.path)}: ${e.title}`,
							})),
						),
					)}
					empty="Nothing imported yet"
				/>
			)}
		</Loaded>
	);
}

/** Settings for every folder: what applies to all of them, then each folder's own. */
function ImportSettings({ folders }: { folders: readonly ImportFolder[] }) {
	const navigate = useNavigate();
	const services = useServices();
	const update = useUpdateImportFolder();
	// A folder added or removed slides the others' settings into their new places.
	const moveGroups = useListMotion();
	return (
		<div ref={moveGroups}>
			<Group title="All folders">
				<FieldRow
					label="Covers for songs bought from Apple"
					description="Fetch the official cover from Apple when importing iTunes songs. Only the album's catalogue number is sent."
					align="center"
				>
					<Switch
						checked={services.isEnabled("appleCovers", false)}
						onChange={(on) => services.setEnabled("appleCovers", on)}
						label="Fetch covers for songs bought from Apple"
					/>
				</FieldRow>
			</Group>
			{folders.length === 0 && (
				<EmptyState icon={<Settings2 />} title="No import folders to set up">
					Each folder's settings show here once it is added.
				</EmptyState>
			)}
			{folders.map((f) => (
				<PlaceSettingsGroup
					key={f.id}
					brand={folderBrand(f.path)}
					title={folderName(f.path)}
					detail={f.path}
					toggle={
						<Switch
							checked={f.enabled}
							onChange={(enabled) => update.mutate({ ...f, enabled })}
							label={`Import from ${folderName(f.path)}`}
						/>
					}
					onOpen={() => void navigate({ to: "/import/$folderId", params: { folderId: f.id } })}
				>
					<ImportFolderSettings folder={f} />
				</PlaceSettingsGroup>
			))}
		</div>
	);
}

import { useIsMutating, useMutationState } from "@tanstack/react-query";
import { FolderOpen, RefreshCw, Trash2 } from "lucide-react";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { FieldRow, Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { type Effect, EffectList } from "#/components/ui/explainer.tsx";
import { BeatLoader } from "#/components/vinyl/states.tsx";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { SCAN_KEY, useLibraryRoot, useResetLibrary, useScan } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

const RESET_EFFECTS: readonly Effect[] = [
	{ tone: "changed", what: "Song list", detail: "Read again from the music folder." },
	{ tone: "lost", what: "Playlists" },
	{ tone: "lost", what: "Tag memberships" },
	{ tone: "lost", what: "Sync records" },
	{ tone: "kept", what: "A backup of the database", detail: "Saved before anything is cleared." },
	{ tone: "kept", what: "Your music files" },
];

/** Where the library lives on disk, how to rescan it, and how to start its database over. */
export function LibrarySettings() {
	const root = useLibraryRoot();
	return (
		<Loaded
			queries={[root]}
			what="the music folder"
			placeholder={
				<Group title="Library" titleHidden>
					<ListPlaceholder rows={2} />
				</Group>
			}
		>
			{() => <MusicFolder />}
		</Loaded>
	);
}

/** The Library section once the folder is read. */
function MusicFolder() {
	const root = useLibraryRoot();
	const scan = useScan();
	const reset = useResetLibrary();
	// Also true while the automatic launch-time rescan is running.
	const scanning = useIsMutating({ mutationKey: SCAN_KEY }) > 0;
	const lastError = useMutationState({
		filters: { mutationKey: SCAN_KEY, status: "error" },
		select: (m) => String(m.state.error),
	}).at(-1);

	return (
		<Group title="Library" titleHidden>
			<FieldRow
				label="Music folder"
				description={
					root.data ? (
						<code data-copyable className="break-all font-mono text-foreground/90 text-xs">
							{root.data}
						</code>
					) : (
						"Choose a folder laid out as artist, album, then songs."
					)
				}
				align="center"
			>
				<Button variant="outline" size="sm" onClick={() => scan.mutate("pick")} disabled={scanning}>
					<FolderOpen />
					{root.data ? "Change folder" : "Choose folder"}
				</Button>
				{root.data && (
					<Button
						variant="outline"
						size="sm"
						onClick={() => scan.mutate("saved")}
						disabled={scanning}
					>
						{scanning ? <BeatLoader /> : <RefreshCw />}
						{scanning ? "Scanning…" : "Rescan"}
					</Button>
				)}
			</FieldRow>
			{lastError && !scanning && (
				<div className={cn(PAGE_SIDES, "py-3")}>
					<ErrorLine>{lastError}</ErrorLine>
				</div>
			)}
			{root.data && (
				<FieldRow label="Reset database" align="center">
					<ConfirmButton
						variant="destructive"
						size="sm"
						disabled={scanning}
						destructive
						confirmLabel="Reset the library database"
						consequence={<EffectList effects={RESET_EFFECTS} />}
						onConfirm={() => reset.mutate()}
					>
						<Trash2 />
						Reset database
					</ConfirmButton>
				</FieldRow>
			)}
			{reset.isError && !scanning && (
				<div className={cn(PAGE_SIDES, "py-3")}>
					<ErrorLine>{String(reset.error)}</ErrorLine>
				</div>
			)}
		</Group>
	);
}

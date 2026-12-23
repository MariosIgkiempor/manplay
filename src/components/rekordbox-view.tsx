import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileDown, FolderOpen } from "lucide-react";
import { useState } from "react";
import { ExportChecklist } from "#/components/export-checklist.tsx";
import { FormFooter } from "#/components/form-frame.tsx";
import { MutationErrors } from "#/components/mutation-errors.tsx";
import { Button } from "#/components/ui/button.tsx";
import { WordTagsFor } from "#/components/word-tags.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { PanelBarTitle } from "#/context/panel-bar.tsx";
import {
	type ExportSelection,
	rekordboxLibrary,
	rekordboxSelection,
	setRekordboxSelection,
	TAGS_BY_NAME,
} from "#/lib/api.ts";
import { chosenCount } from "#/lib/export-rows.ts";
import { EMPTY_SELECTION, plural } from "#/lib/export-selection.ts";
import { timeAgo } from "#/lib/format.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { useTagOrder } from "#/lib/use-library-tags.ts";
import { useRekordbox } from "#/lib/use-rekordbox.ts";
import { useExportSources } from "#/lib/use-usb-export.ts";
import { cn } from "#/lib/utils.ts";

/** The file's name and what it holds, over what goes into it. */
function FileTitle({
	path,
	tracks,
	playlists,
	exportedAt,
}: {
	path: string | null;
	tracks: number | null;
	playlists: number | null;
	exportedAt: number | null;
}) {
	return (
		<div className="space-y-1">
			<h2 className={cn("truncate", typeScale.panelTitle)} data-hint={path ?? undefined}>
				{path === null ? "rekordbox" : (path.split(/[\\/]/).pop() ?? path)}
			</h2>
			<p className="flex flex-wrap gap-x-3 text-muted-foreground text-xs tabular-nums">
				{tracks !== null && <span>{plural(tracks, "song")} in the file</span>}
				{playlists !== null && <span>{plural(playlists, "playlist")}</span>}
				<span>{exportedAt === null ? "Never exported" : `Exported ${timeAgo(exportedAt)}`}</span>
			</p>
		</div>
	);
}

function NoFile({ onChoose, pending }: { onChoose: () => void; pending: boolean }) {
	return (
		<div className="py-6 text-center">
			<Button onClick={onChoose} disabled={pending}>
				<FolderOpen /> Choose location…
			</Button>
		</div>
	);
}

/**
 * Choose what goes into the rekordbox file and write it. The choice is saved with the export, so
 * it always shows what the file holds.
 */
export function RekordboxExport({ onClose }: { onClose: () => void }) {
	const queryClient = useQueryClient();
	const { status, choose } = useRekordbox();
	const saved = useQuery({ queryKey: ["rekordbox-selection"], queryFn: rekordboxSelection });
	const library = useQuery({ queryKey: ["rekordbox-library"], queryFn: rekordboxLibrary });
	const [draft, setDraft] = useState<ExportSelection | null>(null);
	const selection = draft ?? saved.data ?? EMPTY_SELECTION;

	const tagOrder = useTagOrder();
	const exportNow = useMutation({
		mutationFn: (chosen: ExportSelection) =>
			setRekordboxSelection(chosen, tagOrder ?? TAGS_BY_NAME),
		onSuccess: (next) => {
			queryClient.setQueryData(["rekordbox-selection"], next);
			setDraft(null);
			for (const key of [["rekordbox"], ["rekordbox-library"], ["activity", "rekordbox"]]) {
				void queryClient.invalidateQueries({ queryKey: key });
			}
		},
	});

	const path = status.data?.path ?? null;
	const { sources } = useExportSources(selection.tagOnly);
	const count = chosenCount(sources?.lists ?? [], selection);

	return (
		<div className="flex min-h-full flex-col gap-5">
			<PanelBarTitle>
				<span className="truncate font-medium text-sm">Export to rekordbox</span>
			</PanelBarTitle>
			<FileTitle
				path={path}
				tracks={library.data?.tracks ?? null}
				playlists={library.data?.playlists.length ?? null}
				exportedAt={status.data?.exportedAt ?? null}
			/>
			{status.isSuccess && path === null ? (
				<NoFile onChoose={() => choose.mutate()} pending={choose.isPending} />
			) : (
				<>
					<WordTagsFor selection={selection} />
					<ExportChecklist
						selection={selection}
						starting={saved.data ?? null}
						onChange={setDraft}
					/>
				</>
			)}
			<MutationErrors mutations={[exportNow, choose]} />
			{path !== null && (
				<FormFooter
					status={`${plural(count, "playlist")}${draft === null ? " in the file" : ", not exported yet"}`}
				>
					<Button variant="ghost" onClick={onClose} disabled={exportNow.isPending}>
						Cancel
					</Button>
					<Button onClick={() => exportNow.mutate(selection)} disabled={exportNow.isPending}>
						{exportNow.isPending ? "Exporting…" : "Export"}
					</Button>
				</FormFooter>
			)}
		</div>
	);
}

/** The rekordbox export in the side panel, beside the page it was opened from. */
export function RekordboxExportPanel() {
	const detail = useDetail();
	return <RekordboxExport onClose={detail.close} />;
}

/** Button that opens the export in the side panel; nothing is written until its own button is used. */
export function RekordboxExportButton({
	size,
	variant,
	label = "Export…",
}: {
	size?: "sm" | "default";
	variant?: "default" | "outline";
	label?: string;
}) {
	const detail = useDetail();
	const open = detail.view?.kind === "rekordboxExport";
	return (
		<Button
			size={size}
			variant={open ? "secondary" : variant}
			aria-pressed={open}
			onClick={() => (open ? detail.close() : detail.open({ kind: "rekordboxExport" }))}
		>
			<FileDown /> {label}
		</Button>
	);
}

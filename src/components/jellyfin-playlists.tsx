import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ExportChecklist } from "#/components/export-checklist.tsx";
import { FormFooter } from "#/components/form-frame.tsx";
import { MutationErrors } from "#/components/mutation-errors.tsx";
import { EmptyLine, ErrorLine } from "#/components/page.tsx";
import { FieldRow } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { GrowPopover } from "#/components/ui/grow-popover.tsx";
import { WordTagsFor } from "#/components/word-tags.tsx";
import { type ExportSelection, jellyfinServerPlaylists, setJellyfinSelection } from "#/lib/api.ts";
import { chosenCount } from "#/lib/export-rows.ts";
import { EMPTY_SELECTION, plural } from "#/lib/export-selection.ts";
import { ROWS } from "#/lib/page-layout.ts";
import { useJellyfinDestinations } from "#/lib/queries.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { useExportSources } from "#/lib/use-usb-export.ts";

function useChosenCount(selection: ExportSelection): number {
	const { sources } = useExportSources(selection.tagOnly);
	return chosenCount(sources?.lists ?? [], selection);
}

/** The playlists the Jellyfin user has on the server now. */
function OnServer({ targetId }: { targetId: number }) {
	const playlists = useQuery({
		queryKey: ["jellyfin-server-playlists", targetId],
		queryFn: () => jellyfinServerPlaylists(targetId),
		retry: false,
	});
	if (playlists.isError) {
		return <ErrorLine>{String(playlists.error)}</ErrorLine>;
	}
	if (playlists.isPending) {
		return <p className="text-muted-foreground text-sm">Reading Jellyfin…</p>;
	}
	if (playlists.data.length === 0) {
		return <EmptyLine className="px-0">No playlists in Jellyfin yet</EmptyLine>;
	}
	return (
		<ul className={ROWS}>
			{playlists.data.map((p) => (
				<li key={p.name} className="flex justify-between gap-3 py-2 text-sm">
					<span className="truncate">{p.name}</span>
					<span className="shrink-0 text-muted-foreground tabular-nums">
						{plural(p.songs, "song")}
					</span>
				</li>
			))}
		</ul>
	);
}

function Chooser({
	targetId,
	saved,
	onClose,
}: {
	targetId: number;
	saved: ExportSelection;
	onClose: () => void;
}) {
	const queryClient = useQueryClient();
	const [draft, setDraft] = useState<ExportSelection | null>(null);
	const selection = draft ?? saved;
	const count = useChosenCount(selection);
	const save = useMutation({
		mutationFn: setJellyfinSelection,
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ["jellyfin-destinations"] });
			onClose();
		},
	});
	return (
		<div className="flex min-h-full flex-col gap-5">
			<WordTagsFor selection={selection} />
			<ExportChecklist selection={selection} starting={saved} onChange={setDraft} />
			<section className="space-y-1">
				<h3 className={typeScale.label}>In Jellyfin now</h3>
				<OnServer targetId={targetId} />
			</section>
			<MutationErrors mutations={[save]} />
			<FormFooter
				status={`${plural(count, "playlist")}${draft === null ? " chosen" : ", not saved yet"}`}
			>
				<Button variant="ghost" onClick={onClose} disabled={save.isPending}>
					Cancel
				</Button>
				<Button
					onClick={() => save.mutate({ targetId, selection })}
					disabled={draft === null || save.isPending}
				>
					{save.isPending ? "Saving…" : "Save"}
				</Button>
			</FormFooter>
		</div>
	);
}

/** Which playlists go to this destination's Jellyfin server, as a settings row and a drawer. */
export function JellyfinPlaylistsRow({ targetId }: { targetId: number }) {
	const destinations = useJellyfinDestinations();
	const [open, setOpen] = useState(false);
	const saved =
		destinations.data?.find((d) => d.targetId === targetId)?.selection ?? EMPTY_SELECTION;
	const count = useChosenCount(saved);
	return (
		<FieldRow
			label="Playlists"
			description={`${count === 0 ? "None" : count.toLocaleString()} chosen`}
			align="center"
		>
			<GrowPopover
				label="Choose…"
				title="Playlists for Jellyfin"
				open={open}
				onOpenChange={setOpen}
			>
				<Chooser targetId={targetId} saved={saved} onClose={() => setOpen(false)} />
			</GrowPopover>
		</FieldRow>
	);
}

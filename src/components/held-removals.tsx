import { useState } from "react";
import { ErrorLine } from "#/components/page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { useActionState } from "#/lib/action-state.ts";
import { applyFileRemovals, type FileRemoval } from "#/lib/api.ts";
import { timeAgo } from "#/lib/format.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { listNames } from "#/lib/names.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { TRASH } from "#/lib/platform.ts";
import { useKeepFileRemovals, useRefreshFileRemovals } from "#/lib/queries.ts";
import {
	goneText,
	keepConsequence,
	onThisDevice,
	type RemovalGroup,
	removalBy,
	removalDetail,
	removalGroups,
	removalsTitle,
	removeConsequence,
	removedBy,
	songTitle,
} from "#/lib/removals.ts";
import { cn } from "#/lib/utils.ts";

/** How many removed songs are listed before the rest becomes a count. */
const REMOVALS_SHOWN = 8;

/** As tall as a finger needs on a phone, where one answer sits right over the next song's. */
const FINGER = "max-sm:h-11 max-sm:px-3 max-sm:text-sm";

function capitalised(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The two answers to a removal: for one song of a group, or for all of them. */
function Answers({
	removals,
	busy,
	onKeep,
	onRemove,
}: {
	removals: FileRemoval[];
	busy: boolean;
	onKeep: (audioFps: string[]) => void;
	onRemove: (audioFps: string[]) => void;
}) {
	const all = removals.length > 1;
	const size = all ? "sm" : "xs";
	const audioFps = removals.map((removal) => removal.audioFp);
	const [first] = removals;
	const what =
		all || !first ? `${removals.length.toLocaleString()} songs` : `“${songTitle(first)}”`;
	const trashes = removals.some((removal) => removal.onThisDevice === "file");
	return (
		<>
			<ConfirmButton
				size={size}
				className={FINGER}
				variant="outline"
				disabled={busy}
				confirmLabel={`Keep ${what} for everyone`}
				consequence={keepConsequence(removals)}
				onConfirm={() => onKeep(audioFps)}
			>
				{all ? "Keep the songs" : "Keep"}
			</ConfirmButton>
			<ConfirmButton
				size={size}
				className={FINGER}
				variant="outline"
				destructive
				disabled={busy}
				confirmLabel={trashes ? `Move ${what} to the ${TRASH}` : `Remove ${what} for everyone`}
				consequence={removeConsequence(removals)}
				onConfirm={() => onRemove(audioFps)}
			>
				{all ? "Remove them" : "Remove"}
			</ConfirmButton>
		</>
	);
}

/** Removals that wait for one reason: the songs, and the two answers for each and for all. */
function Group({ group }: { group: RemovalGroup }) {
	const { removals } = group;
	const keep = useKeepFileRemovals();
	const refreshRemovals = useRefreshFileRemovals();
	const remove = useActionState((audioFps: string[]) => applyFileRemovals(audioFps), {
		removes: true,
		onDone: refreshRemovals,
		onFailed: () => void refreshRemovals(),
	});
	const answers = {
		busy: keep.isPending || remove.pending,
		onKeep: (audioFps: string[]) => keep.mutate(audioFps),
		onRemove: (audioFps: string[]) => void remove.start(audioFps),
	};
	const [all, setAll] = useState(false);
	const shown = all ? removals : removals.slice(0, REMOVALS_SHOWN);
	const more = removals.length - shown.length;
	const several = removedBy(removals).kind === "several";
	// One device at about one time says so once, above the songs; otherwise each song does.
	const latest = Math.max(...removals.map((removal) => removal.at));
	const gone = keep.data?.gone ?? [];
	return (
		<div className={cn(PAGE_SIDES, "space-y-3 py-4")}>
			<div>
				<p className="font-medium text-sm">{removalsTitle(removals)}</p>
				<p className="text-muted-foreground text-xs">
					{!several && `${capitalised(timeAgo(latest))}. `}
					{group.text}
				</p>
			</div>
			<ul {...LIST_GROUP} className="space-y-1.5">
				{shown.map((removal) => (
					<li key={removal.audioFp} className="flex items-center gap-2 text-sm">
						<div className="min-w-0 flex-1">
							<div className="truncate">
								{songTitle(removal)}
								{removal.artist && (
									<span className="text-muted-foreground"> · {listNames(removal.artist)}</span>
								)}
							</div>
							<div className="truncate text-muted-foreground text-xs">
								{[
									onThisDevice(removal),
									removal.path,
									several && `${removalBy(removal)}, ${timeAgo(removal.at)}`,
									removalDetail(removal, timeAgo),
								]
									.filter(Boolean)
									.join(" · ")}
							</div>
						</div>
						<Answers removals={[removal]} {...answers} />
					</li>
				))}
				{more > 0 && (
					<li>
						<Button
							variant="ghost"
							size="xs"
							className={cn(FINGER, "-ml-2 text-primary max-sm:-ml-3")}
							onClick={() => setAll(true)}
						>
							Show {more.toLocaleString()} more
						</Button>
					</li>
				)}
			</ul>
			{removals.length > 1 && (
				<div className="flex flex-wrap gap-2">
					<Answers removals={removals} {...answers} />
				</div>
			)}
			{keep.isError && <ErrorLine>{String(keep.error)}</ErrorLine>}
			{remove.state.phase === "failed" && <ErrorLine>{String(remove.state.error)}</ErrorLine>}
			{gone.length > 0 && <ErrorLine>Not kept. {goneText(gone)}</ErrorLine>}
		</div>
	);
}

/**
 * Songs removed from the shared library whose removal waits for the user, by what it waits for.
 * Until they answer, the files stay where they are.
 */
export function HeldRemovals({ removals }: { removals: FileRemoval[] }) {
	return removalGroups(removals).map((group) => <Group key={group.why} group={group} />);
}

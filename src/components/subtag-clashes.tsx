import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleDot } from "lucide-react";
import { useMemo, useState } from "react";
import { CreditLine } from "#/components/credit-line.tsx";
import { ErrorLine } from "#/components/page.tsx";
import {
	PanelIntro,
	PROBLEM_ROW,
	ProblemList,
	ProblemsCleared,
	ProblemText,
} from "#/components/problem-panel.tsx";
import { Button } from "#/components/ui/button.tsx";
import { PanelBarTitle } from "#/context/panel-bar.tsx";
import { useUndo } from "#/context/undo-context.ts";
import { listTags, type Track } from "#/lib/api.ts";
import {
	type ClashBranch,
	clashingSongs,
	type OneOfClash,
	oneOfClashes,
} from "#/lib/one-of-clashes.ts";
import { useTracks } from "#/lib/queries.ts";
import { queueTagChange, takenOffText } from "#/lib/use-tag-keys.ts";
import { TAG_REFRESH, tagTracksUndoable } from "#/lib/use-tag-tracks.ts";

const songsText = (n: number) => (n === 1 ? "1 song" : `${n} songs`);

/** The library's clashes with one-of tags, and its songs by id; empty while either loads. */
function useClashes(): { clashes: OneOfClash[]; byId: ReadonlyMap<number, Track> } {
	const tracks = useTracks().data;
	const tags = useQuery({ queryKey: ["tags"], queryFn: listTags }).data;
	return useMemo(
		() => ({
			clashes: tracks && tags ? oneOfClashes(tracks, tags) : [],
			byId: new Map((tracks ?? []).map((t) => [t.id, t])),
		}),
		[tracks, tags],
	);
}

/** How many songs hold more than one subtag of a tag that takes one per song. */
export function useSubtagClashCount(): number {
	return clashingSongs(useClashes().clashes);
}

/**
 * Status bar notice: songs holding more than one subtag of a tag that takes one per song. Hidden
 * when none do.
 */
export function SubtagClashesIndicator({ onClick }: { onClick: () => void }) {
	const songs = useSubtagClashCount();
	if (songs === 0) {
		return null;
	}
	return (
		<button
			type="button"
			onClick={onClick}
			data-hint={`${songsText(songs)} with more than one subtag of a tag that takes one. Show them.`}
			aria-label={`${songsText(songs)} with clashing subtags`}
			className="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-warning hover:bg-warning/15"
		>
			<CircleDot className="size-3.5" />
			{songs} subtag {songs === 1 ? "clash" : "clashes"}
		</button>
	);
}

/** Keeps one branch on a song: tagging it with that tag again takes the other branches off. */
function useKeepBranch() {
	const queryClient = useQueryClient();
	const { record, note } = useUndo();
	const [error, setError] = useState<unknown>(null);
	const keep = (track: Track, branch: ClashBranch) => {
		setError(null);
		queueTagChange(async () => {
			const { takenOff } = await tagTracksUndoable(branch.keep, [track], record);
			await Promise.all(
				TAG_REFRESH.map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
			);
			return takenOff;
		})
			.then((takenOff) =>
				note(`Kept ${branch.label} on “${track.title}”${takenOffText(takenOff)}`, {
					undoable: true,
				}),
			)
			.catch(setError);
	};
	return { keep, error };
}

/** One song and the branches it holds, each a button that keeps it. */
function ClashRow({
	clash,
	track,
	onKeep,
}: {
	clash: OneOfClash;
	track: Track;
	onKeep: (track: Track, branch: ClashBranch) => void;
}) {
	return (
		<li className={PROBLEM_ROW}>
			<ProblemText
				name={track.title}
				where={<CreditLine artist={track.artist} album={track.album} />}
				notes={clash.branches.map((b) => ({ text: b.label, tone: "warning" as const }))}
			/>
			<div className="flex shrink-0 flex-wrap justify-end gap-1">
				{clash.branches.map((branch) => (
					<Button
						key={branch.keep}
						type="button"
						size="xs"
						className="max-sm:h-11 max-sm:text-sm"
						variant="outline"
						data-hint={`Keep ${branch.label}; the other subtags of ${clash.group} come off`}
						onClick={() => onKeep(track, branch)}
					>
						Keep {branch.label}
					</Button>
				))}
			</div>
		</li>
	);
}

/** The clashes grouped by their one-of tag, in the order the tags first clash. */
function byGroup(clashes: readonly OneOfClash[]): [string, OneOfClash[]][] {
	const groups = new Map<string, OneOfClash[]>();
	for (const clash of clashes) {
		groups.set(clash.group, [...(groups.get(clash.group) ?? []), clash]);
	}
	return [...groups];
}

/**
 * The side panel listing the songs that clash with a one-of tag, by tag, each with a button per
 * subtag to keep that one. Each keep is one undo.
 */
export function SubtagClashesPanel() {
	const { clashes, byId } = useClashes();
	const { keep, error } = useKeepBranch();
	return (
		<>
			<PanelBarTitle>Subtag clashes</PanelBarTitle>
			{clashes.length === 0 ? (
				<ProblemsCleared title="No clashes">
					Every song holds one subtag of each tag that takes one per song.
				</ProblemsCleared>
			) : (
				<div className="space-y-4">
					<PanelIntro>
						These songs have several subtags of a one-per-song tag. Keep one; the others come off.
					</PanelIntro>
					{error != null && <ErrorLine>{String(error)}</ErrorLine>}
					{byGroup(clashes).map(([group, rows]) => (
						<ProblemList key={group} title={group} description={songsText(rows.length)}>
							{rows.flatMap((clash) => {
								const track = byId.get(clash.trackId);
								return track
									? [<ClashRow key={clash.trackId} clash={clash} track={track} onKeep={keep} />]
									: [];
							})}
						</ProblemList>
					))}
				</div>
			)}
		</>
	);
}

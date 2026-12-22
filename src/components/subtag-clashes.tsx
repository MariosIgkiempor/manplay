import { useQueryClient } from "@tanstack/react-query";
import { CircleDot } from "lucide-react";
import { useMemo, useState } from "react";
import { Pick } from "#/components/answer.tsx";
import { ErrorLine } from "#/components/page.tsx";
import {
	PanelIntro,
	PROBLEM_ROW,
	ProblemList,
	ProblemsCleared,
	ProblemText,
} from "#/components/problem-panel.tsx";
import { Song } from "#/components/song.tsx";
import { StatusNotice } from "#/components/status-notice.tsx";
import { PanelBarTitle } from "#/context/panel-bar.tsx";
import { useUndo } from "#/context/undo-context.ts";
import type { Track } from "#/lib/api.ts";
import { countOf } from "#/lib/format.ts";
import {
	type ClashBranch,
	clashingSongs,
	type OneOfClash,
	oneOfClashes,
} from "#/lib/one-of-clashes.ts";
import { PHONE_CONTROLS } from "#/lib/page-layout.ts";
import { useTracks } from "#/lib/queries.ts";
import { useInTagOrder, useLibraryTags } from "#/lib/use-library-tags.ts";
import { queueTagChange, takenOffText } from "#/lib/use-tag-keys.ts";
import { TAG_REFRESH, tagTracksUndoable } from "#/lib/use-tag-tracks.ts";
import { cn } from "#/lib/utils.ts";

/** The library's clashes with one-of tags, and its songs by id; empty while either loads. */
function useClashes(): { clashes: OneOfClash[]; byId: ReadonlyMap<number, Track> } {
	const tracks = useTracks().data;
	const tags = useLibraryTags().data;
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
		<StatusNotice
			icon={<CircleDot />}
			onClick={onClick}
			data-hint={`${countOf(songs, "song")} with more than one subtag of a tag that takes one. Show them.`}
			aria-label={`${countOf(songs, "song")} with clashing subtags`}
		>
			{countOf(songs, "subtag clash", "subtag clashes")}
		</StatusNotice>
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

/** One song and the branches it holds, one pressed to keep it. */
function ClashRow({
	clash,
	track,
	onKeep,
}: {
	clash: OneOfClash;
	track: Track;
	onKeep: (track: Track, branch: ClashBranch) => void;
}) {
	const inTagOrder = useInTagOrder();
	return (
		<li className={PROBLEM_ROW}>
			<ProblemText>
				<Song song={track}>
					<Song.Names />
				</Song>
			</ProblemText>
			<Pick
				label={`Keep one ${clash.group} subtag on “${track.title}”`}
				onPick={(keep) => {
					const branch = clash.branches.find((b) => b.keep === keep);
					if (branch) {
						onKeep(track, branch);
					}
				}}
			>
				{inTagOrder(clash.branches, (branch) => branch.keep).map((branch) => (
					<Pick.Side
						key={branch.keep}
						value={branch.keep}
						hint={`Keep ${branch.label}; the other subtags of ${clash.group} come off`}
					>
						{branch.label}
					</Pick.Side>
				))}
			</Pick>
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
				<ProblemsCleared title="No clashes" />
			) : (
				<div className={cn("space-y-4", PHONE_CONTROLS)}>
					<PanelIntro>
						These songs have several subtags of a one-per-song tag. Keep one; the others come off.
					</PanelIntro>
					{error != null && <ErrorLine>{String(error)}</ErrorLine>}
					{byGroup(clashes).map(([group, rows]) => (
						<ProblemList key={group} title={group} description={countOf(rows.length, "song")}>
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

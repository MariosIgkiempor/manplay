import { useQueryClient } from "@tanstack/react-query";
import { Drum } from "lucide-react";
import { useState } from "react";
import { Pick } from "#/components/answer.tsx";
import { Change } from "#/components/change.tsx";
import { CueMark } from "#/components/cue-mark.tsx";
import { ErrorLine } from "#/components/page.tsx";
import {
	PanelActions,
	PanelIntro,
	ProblemList,
	ProblemsCleared,
} from "#/components/problem-panel.tsx";
import { StatusNotice } from "#/components/status-notice.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Button } from "#/components/ui/button.tsx";
import { PanelBarTitle } from "#/context/panel-bar.tsx";
import { useUndo } from "#/context/undo-context.ts";
import { chooseCues, type DifferingCues, type Track, unchooseCues } from "#/lib/api.ts";
import type { Cue } from "#/lib/cues.ts";
import { countOf } from "#/lib/format.ts";
import { PHONE_CONTROLS } from "#/lib/page-layout.ts";
import {
	CUES_KEY_PREFIX,
	DIFFERING_CUES_KEY,
	useDeviceName,
	useDifferingCues,
	useTracks,
} from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

/**
 * Status bar notice: songs that had other cues on this device than in the shared library when the
 * two met. Hidden when there are none.
 */
export function DifferingCuesIndicator({ onClick }: { onClick: () => void }) {
	const songs = useDifferingCues().data?.length ?? 0;
	if (songs === 0) {
		return null;
	}
	return (
		<StatusNotice icon={<Drum />} onClick={onClick}>
			Different cues on {countOf(songs, "song")}
		</StatusNotice>
	);
}

type Keep = "own" | "used";

/** Uses one set of cues for songs, on every device; one undo puts both sets back. */
function useChooseCues() {
	const queryClient = useQueryClient();
	const { record, note } = useUndo();
	const [error, setError] = useState<unknown>(null);
	const refresh = async () => {
		await Promise.all(
			[DIFFERING_CUES_KEY, CUES_KEY_PREFIX].map((queryKey) =>
				queryClient.invalidateQueries({ queryKey }),
			),
		);
	};
	const choose = async (songs: readonly DifferingCues[], keep: Keep) => {
		setError(null);
		try {
			await chooseCues(
				songs.map((song) => song.audioFp),
				keep,
			);
			record({
				label: `choice of cues on ${countOf(songs.length, "song")}`,
				run: async () => {
					await unchooseCues(songs);
					await refresh();
				},
			});
			note(
				keep === "own"
					? `Using this device's cues on ${countOf(songs.length, "song")}`
					: `Kept the shared cues on ${countOf(songs.length, "song")}`,
				{ undoable: true },
			);
		} catch (e) {
			setError(e);
		}
		await refresh();
	};
	return { choose, error };
}

/** One of the two sets a song has, under the song. */
function CueSet({ label, cues }: { label: string; cues: readonly Cue[] }) {
	return (
		<Change.Field label={label}>
			<span className="flex min-w-0 flex-wrap items-center gap-x-2.5">
				{cues.length === 0 && <span className="text-muted-foreground">No cues</span>}
				{cues.map((cue) => (
					<CueMark key={`${cue.slot}/${cue.start}`} cue={cue} />
				))}
			</span>
		</Change.Field>
	);
}

/** A song with two sets of cues, and the choice between them. */
function DifferingRow({
	song,
	track,
	device,
	onChoose,
}: {
	song: DifferingCues;
	track: Track | undefined;
	device: string;
	onChoose: (keep: Keep) => void;
}) {
	return (
		<Timeline.Row
			className="px-3 py-2.5"
			row={{
				key: song.audioFp,
				op: "wait",
				subject: { kind: "song", song: track ?? { title: "Untitled", artist: "", trackId: null } },
				details: [],
			}}
		>
			<CueSet label="Shared, in use" cues={song.used} />
			<CueSet label="This device" cues={song.own} />
			<Change.Line className="pt-1">
				<Pick label={`Cues for “${track?.title ?? ""}”`} onPick={onChoose}>
					<Pick.Side value="used">Shared · {song.used.length}</Pick.Side>
					<Pick.Side value="own">
						{device} · {song.own.length}
					</Pick.Side>
				</Pick>
			</Change.Line>
		</Timeline.Row>
	);
}

/** The side panel listing the songs with two sets of cues, to choose one for each or for all. */
export function DifferingCuesPanel() {
	const { data: songs = [], error: readError } = useDifferingCues();
	const tracks = useTracks().data;
	const { choose, error } = useChooseCues();
	const device = useDeviceName().name.data ?? "This device";
	const failure = error ?? readError;
	return (
		<>
			<PanelBarTitle>Different cues</PanelBarTitle>
			{failure != null && <ErrorLine>{String(failure)}</ErrorLine>}
			{songs.length === 0 ? (
				<ProblemsCleared title="Nothing to choose" />
			) : (
				<div className={cn("space-y-4", PHONE_CONTROLS)}>
					<PanelIntro>Your choice goes to every device.</PanelIntro>
					{songs.length > 1 && (
						<PanelActions>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => void choose(songs, "own")}
							>
								This device's for all
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => void choose(songs, "used")}
							>
								Shared for all
							</Button>
						</PanelActions>
					)}
					<ProblemList>
						{songs.map((song) => (
							<DifferingRow
								key={song.audioFp}
								song={song}
								track={tracks?.find((t) => t.id === song.trackId)}
								device={device}
								onChoose={(keep) => void choose([song], keep)}
							/>
						))}
					</ProblemList>
				</div>
			)}
		</>
	);
}

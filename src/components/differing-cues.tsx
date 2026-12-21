import { useQueryClient } from "@tanstack/react-query";
import { Drum } from "lucide-react";
import { useState } from "react";
import { Pick } from "#/components/answer.tsx";
import { ErrorLine } from "#/components/page.tsx";
import {
	PanelActions,
	PanelIntro,
	PROBLEM_ROW,
	ProblemList,
	ProblemsCleared,
	ProblemText,
} from "#/components/problem-panel.tsx";
import { Song } from "#/components/song.tsx";
import { StatusNotice } from "#/components/status-notice.tsx";
import { Button } from "#/components/ui/button.tsx";
import { PanelBarTitle } from "#/context/panel-bar.tsx";
import { useUndo } from "#/context/undo-context.ts";
import { chooseCues, type DifferingCues, unchooseCues } from "#/lib/api.ts";
import { type Cue, MEMORY_COLOR, PAD_LETTERS, START_COLOR, stamp } from "#/lib/cues.ts";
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
		<StatusNotice
			icon={<Drum />}
			onClick={onClick}
			data-hint={`This device had other cues than the shared library on ${countOf(songs, "song")}. Pick which to use.`}
		>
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

const colorOf = (cue: Cue) =>
	cue.main ? START_COLOR : cue.slot === null ? MEMORY_COLOR : cue.color || undefined;

const nameOf = (cue: Cue) =>
	cue.slot === null ? (cue.main ? "Start" : "Memory") : (PAD_LETTERS[cue.slot] ?? "");

/** One of the two sets a song has. */
function CueSet({ label, cues }: { label: string; cues: readonly Cue[] }) {
	return (
		<div>
			<div className="text-muted-foreground text-xs">{label}</div>
			<ul className="flex flex-wrap gap-x-3 gap-y-0.5 pt-0.5 text-xs tabular-nums">
				{cues.length === 0 && <li className="text-muted-foreground">No cues</li>}
				{cues.map((cue) => (
					<li
						key={`${cue.slot}/${cue.start}`}
						className="flex min-w-0 max-w-full items-center gap-1"
					>
						<span
							aria-hidden
							className={cn("size-2 shrink-0 rounded-sm", !colorOf(cue) && "bg-foreground/30")}
							style={{ background: colorOf(cue) }}
						/>
						<span className="font-medium">{nameOf(cue)}</span>
						<span>{stamp(cue.start)}</span>
						{cue.name !== "" && <span className="truncate text-muted-foreground">{cue.name}</span>}
					</li>
				))}
			</ul>
		</div>
	);
}

/** The side panel listing the songs with two sets of cues, to pick one for each or for all. */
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
				<ProblemsCleared title="Nothing to pick" />
			) : (
				<div className={cn("space-y-4", PHONE_CONTROLS)}>
					<PanelIntro>
						The shared cues play until you pick. Your pick goes to every device.
					</PanelIntro>
					{songs.length > 1 && (
						<PanelActions>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => void choose(songs, "own")}
							>
								Use this device's for all
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => void choose(songs, "used")}
							>
								Keep the shared ones for all
							</Button>
						</PanelActions>
					)}
					<ProblemList title="Two sets of cues" description={countOf(songs.length, "song")}>
						{songs.map((song) => {
							const track = tracks?.find((t) => t.id === song.trackId);
							return (
								<li key={song.audioFp} className={cn(PROBLEM_ROW, "flex-col items-stretch gap-2")}>
									<div className="flex items-start gap-3">
										<ProblemText>
											{track && (
												<Song song={track}>
													<Song.Names />
												</Song>
											)}
										</ProblemText>
										<Pick
											label={`Cues for “${track?.title ?? ""}”`}
											onPick={(keep: Keep) => void choose([song], keep)}
										>
											<Pick.Side value="used" hint="Keep the shared ones and forget this device's">
												Shared · {song.used.length}
											</Pick.Side>
											<Pick.Side value="own" hint="Use this device's on every device">
												{device} · {song.own.length}
											</Pick.Side>
										</Pick>
									</div>
									<CueSet label="Shared library, in use" cues={song.used} />
									<CueSet label="This device had" cues={song.own} />
								</li>
							);
						})}
					</ProblemList>
				</div>
			)}
		</>
	);
}

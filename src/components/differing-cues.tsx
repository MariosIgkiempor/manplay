import { useQueryClient } from "@tanstack/react-query";
import { Drum } from "lucide-react";
import { useState } from "react";
import { CreditLine } from "#/components/credit-line.tsx";
import { ErrorLine } from "#/components/page.tsx";
import {
	PanelActions,
	PanelIntro,
	PROBLEM_ROW,
	ProblemList,
	ProblemsCleared,
	ProblemText,
} from "#/components/problem-panel.tsx";
import { Button } from "#/components/ui/button.tsx";
import { PanelBarTitle } from "#/context/panel-bar.tsx";
import { useUndo } from "#/context/undo-context.ts";
import { chooseCues, type DifferingCues, unchooseCues } from "#/lib/api.ts";
import { type Cue, MEMORY_COLOR, PAD_LETTERS, START_COLOR, stamp } from "#/lib/cues.ts";
import { CUES_KEY_PREFIX, DIFFERING_CUES_KEY, useDifferingCues, useTracks } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

const songsText = (n: number) => (n === 1 ? "1 song" : `${n} songs`);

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
		<button
			type="button"
			onClick={onClick}
			data-hint={`This computer had other cues than the shared library on ${songsText(songs)}. Pick which to use.`}
			className="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-warning hover:bg-warning/15"
		>
			<Drum className="size-3.5" />
			Different cues on {songsText(songs)}
		</button>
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
				label: `Choice of cues on ${songsText(songs.length)}`,
				run: async () => {
					await unchooseCues(songs);
					await refresh();
				},
			});
			note(
				keep === "own"
					? `Using this computer's cues on ${songsText(songs.length)}`
					: `Kept the shared cues on ${songsText(songs.length)}`,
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

/** One of the two sets a song has, and the button that uses it. */
function CueSetLine({
	label,
	cues,
	button,
	hint,
	primary = false,
	onUse,
}: {
	label: string;
	cues: readonly Cue[];
	button: string;
	hint: string;
	primary?: boolean;
	onUse: () => void;
}) {
	return (
		<div className="flex items-start gap-3">
			<div className="min-w-0 flex-1">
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
							{cue.name !== "" && (
								<span className="truncate text-muted-foreground">{cue.name}</span>
							)}
						</li>
					))}
				</ul>
			</div>
			<Button
				type="button"
				size="xs"
				variant={primary ? "secondary" : "outline"}
				className="shrink-0"
				data-hint={hint}
				onClick={onUse}
			>
				{button}
			</Button>
		</div>
	);
}

/** The side panel listing the songs with two sets of cues, to pick one for each or for all. */
export function DifferingCuesPanel() {
	const { data: songs = [], error: readError } = useDifferingCues();
	const tracks = useTracks().data;
	const { choose, error } = useChooseCues();
	const failure = error ?? readError;
	return (
		<>
			<PanelBarTitle>Different cues</PanelBarTitle>
			{failure != null && <ErrorLine>{String(failure)}</ErrorLine>}
			{songs.length === 0 ? (
				<ProblemsCleared title="Nothing to pick">
					Every song has the same cues here and in the shared library.
				</ProblemsCleared>
			) : (
				<div className="space-y-4">
					<PanelIntro>
						These songs had cues on this computer and other ones in the shared library. The shared
						ones are in use now; this computer's are kept until you pick. What you pick goes to
						every device.
					</PanelIntro>
					{songs.length > 1 && (
						<PanelActions>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => void choose(songs, "own")}
							>
								Use this computer's for all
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
					<ProblemList title="Two sets of cues" description={songsText(songs.length)}>
						{songs.map((song) => {
							const track = tracks?.find((t) => t.id === song.trackId);
							return (
								<li key={song.audioFp} className={cn(PROBLEM_ROW, "flex-col items-stretch gap-2")}>
									<ProblemText
										name={track?.title ?? ""}
										where={track && <CreditLine artist={track.artist} album={track.album} />}
									/>
									<CueSetLine
										label="Shared library, in use"
										cues={song.used}
										button="Keep the shared ones"
										hint="Keep these and forget this computer's"
										onUse={() => void choose([song], "used")}
									/>
									<CueSetLine
										label="This computer had"
										cues={song.own}
										button="Use these"
										hint="Use these on every device"
										primary
										onUse={() => void choose([song], "own")}
									/>
								</li>
							);
						})}
					</ProblemList>
				</div>
			)}
		</>
	);
}

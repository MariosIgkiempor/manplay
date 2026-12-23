import { Answer } from "#/components/answer.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { RouteName, When } from "#/components/when.tsx";
import { useActionState } from "#/lib/action-state.ts";
import { applyFileRemovals, type DeleteHold, type FileRemoval } from "#/lib/api.ts";
import { countOf, timeAgo } from "#/lib/format.ts";
import { devicesPlace } from "#/lib/library-changes.ts";
import { PHONE_CONTROLS } from "#/lib/page-layout.ts";
import { TRASH } from "#/lib/platform.ts";
import { useDecideDeletes, useKeepFileRemovals, useRefreshFileRemovals } from "#/lib/queries.ts";
import {
	goneText,
	keepConsequence,
	type RemovalGroup,
	removalGroups,
	removalRow,
	removeConsequence,
	removersPlace,
	songTitle,
} from "#/lib/removals.ts";

/**
 * What keeping and removing ask before they act, for one song of a group or for all of them. The
 * removal is not undone from here: the Remote Library has its copy only after the next sync, or
 * none at all, so it asks first.
 */
function questions(removals: readonly FileRemoval[]) {
	const [first] = removals;
	const what =
		removals.length > 1 || !first ? countOf(removals.length, "song") : `“${songTitle(first)}”`;
	const trashes = removals.some((removal) => removal.onThisDevice === "file");
	return {
		keep: { label: `Keep ${what} for everyone`, consequence: keepConsequence(removals) },
		remove: {
			label: trashes ? `Move ${what} to the ${TRASH}` : `Remove ${what} for everyone`,
			consequence: removeConsequence(removals),
		},
	};
}

/** Removals that wait for one reason: the songs, and the two answers for each and for all. */
function WaitingSongs({ group }: { group: RemovalGroup }) {
	const { removals } = group;
	const keep = useKeepFileRemovals();
	const refreshRemovals = useRefreshFileRemovals();
	const remove = useActionState((audioFps: string[]) => applyFileRemovals(audioFps), {
		removes: true,
		onDone: refreshRemovals,
		onFailed: () => void refreshRemovals(),
	});
	const busy = keep.isPending || remove.pending;
	const keepSongs = (some: readonly FileRemoval[]) => keep.mutate(some.map((r) => r.audioFp));
	const removeSongs = (some: readonly FileRemoval[]) =>
		void remove.start(some.map((r) => r.audioFp));
	const by = removersPlace(removals);
	const several = by.kind === "devices" && by.devices.length > 1;
	const gone = keep.data?.gone ?? [];
	const answers = (removal: FileRemoval) => {
		const one = questions([removal]);
		return (
			<Answer label={`Keep or remove “${songTitle(removal)}”`}>
				<Answer.Keep
					hint="Keep"
					label={one.keep.label}
					ask={one.keep}
					disabled={busy}
					onPress={() => keepSongs([removal])}
				/>
				<Answer.Go
					hint="Remove"
					label={one.remove.label}
					ask={one.remove}
					disabled={busy}
					onPress={() => removeSongs([removal])}
				/>
			</Answer>
		);
	};
	const waiting = new Map(removals.map((removal) => [removal.audioFp, removal]));
	return (
		<Timeline.Moment className={PHONE_CONTROLS}>
			<Timeline.Head who={<RouteName route={{ kind: "at", place: by }} />}>
				{/* One device at about one time says when once, here; otherwise each song does. */}
				{!several && <When at={Math.max(...removals.map((removal) => removal.at))} />}
				<Timeline.Counts counts={[{ op: "remove", n: removals.length }]} />
			</Timeline.Head>
			<p className="pl-5 text-muted-foreground text-xs">{group.text}</p>
			<Timeline.Rows rows={removals.map((r) => removalRow(r, { several, ago: timeAgo }))}>
				{(row) => {
					const removal = waiting.get(row.key);
					return <Timeline.Row key={row.key} row={row} aside={removal && answers(removal)} />;
				}}
			</Timeline.Rows>
			{removals.length > 1 && (
				<HoldAnswers
					busy={busy}
					keep={{ ...questions(removals).keep, text: "Keep the songs" }}
					remove={{ ...questions(removals).remove, text: "Remove them" }}
					onKeep={() => keepSongs(removals)}
					onRemove={() => removeSongs(removals)}
				/>
			)}
			{keep.isError && <ErrorLine>{String(keep.error)}</ErrorLine>}
			{remove.state.phase === "failed" && <ErrorLine>{String(remove.state.error)}</ErrorLine>}
			{gone.length > 0 && <ErrorLine>Not kept. {goneText(gone)}</ErrorLine>}
		</Timeline.Moment>
	);
}

/** Tags and playlists whose deletion a sync held back, for being so many at once. */
export function HeldDeletions({ hold }: { hold: DeleteHold }) {
	const decide = useDecideDeletes();
	const rest = hold.count - hold.names.length;
	return (
		<Timeline.Moment className={PHONE_CONTROLS}>
			<Timeline.Head who={<RouteName route={{ kind: "at", place: devicesPlace(hold.by) }} />}>
				<When at={hold.at} />
				<Timeline.Counts counts={[{ op: "remove", n: hold.count }]} />
			</Timeline.Head>
			<p className="pl-5 text-muted-foreground text-xs">Nothing else arrives until you choose.</p>
			<Timeline.Rows
				rows={hold.names.map((name) => ({
					key: name,
					op: "remove",
					subject: { kind: "item", itemKind: "other", name },
					details: [],
				}))}
			/>
			{rest > 0 && (
				<p className="pl-6 text-muted-foreground text-xs">and {rest.toLocaleString()} more</p>
			)}
			<HoldAnswers
				busy={decide.isPending}
				keep={{
					text: "Keep them",
					label: "Keep them for everyone",
					consequence: "Every device gets them back, with their songs.",
				}}
				remove={{
					text: "Delete them here",
					label: "Delete them here too",
					consequence: "Kept for 90 days in Recently deleted.",
				}}
				onKeep={() => decide.mutate("keep")}
				onRemove={() => decide.mutate("apply")}
			/>
			{decide.isError && <ErrorLine>{String(decide.error)}</ErrorLine>}
		</Timeline.Moment>
	);
}

/** One of the two answers for everything held: its button, and the question it asks first. */
interface HoldAnswer {
	text: string;
	label: string;
	consequence?: string;
}

/** The two answers for everything one moment holds back. */
function HoldAnswers({
	busy,
	keep,
	remove,
	onKeep,
	onRemove,
}: {
	busy: boolean;
	keep: HoldAnswer;
	remove: HoldAnswer;
	onKeep: () => void;
	onRemove: () => void;
}) {
	return (
		<div className="flex flex-wrap gap-2 pt-2 pb-1">
			<ConfirmButton
				size="sm"
				variant="outline"
				disabled={busy}
				confirmLabel={keep.label}
				consequence={keep.consequence}
				onConfirm={onKeep}
			>
				{keep.text}
			</ConfirmButton>
			<ConfirmButton
				size="sm"
				variant="outline"
				destructive
				disabled={busy}
				confirmLabel={remove.label}
				consequence={remove.consequence}
				onConfirm={onRemove}
			>
				{remove.text}
			</ConfirmButton>
		</div>
	);
}

/**
 * Songs removed from the Remote Library whose removal waits for the user, by what it waits for.
 * Until they answer, the files stay where they are.
 */
export function HeldRemovals({ removals }: { removals: FileRemoval[] }) {
	return removalGroups(removals).map((group) => <WaitingSongs key={group.why} group={group} />);
}

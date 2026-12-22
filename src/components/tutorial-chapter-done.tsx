import { Check } from "lucide-react";
import { useLayoutEffect } from "react";
import { BurstingTick, useCelebrationParts } from "#/components/bursting-tick.tsx";
import { Button } from "#/components/ui/button.tsx";
import { celebrate } from "#/lib/celebrate-motion.ts";
import { type ChapterId, countDone, useTutorialProgress } from "#/lib/tutorial.ts";
import { leaveTutorialSandbox } from "#/lib/tutorial-sandbox.ts";
import { TOUR_END, TOUR_OTHERS_LEFT } from "#/lib/tutorial-script.ts";
import { chapterIn, nextBuiltChapter, type Tutorial } from "#/lib/tutorials.ts";
import { cn } from "#/lib/utils.ts";

/** What makes a button of the tutorial's card one a finger can hit. */
export const FINGER_SIZED = "pointer-coarse:h-11 pointer-coarse:px-4";

/**
 * The card at the end of a chapter: a tick that springs in, ripples and bursts as it lands, the
 * words rising in under it, the row of chapters with this one's dot filling, and the way on to
 * the next chapter or back to the index.
 */
export function ChapterDone({
	tutorial,
	chapter,
	carryOn,
}: {
	tutorial: Tutorial;
	chapter: ChapterId;
	carryOn: () => Promise<void>;
}) {
	const progress = useTutorialProgress();
	const refs = useCelebrationParts();
	// biome-ignore lint/correctness/useExhaustiveDependencies: plays once, as the card opens
	useLayoutEffect(() => {
		const parts = refs.parts();
		if (parts !== null) {
			void celebrate(parts);
		}
	}, []);
	const { chapters, steps } = tutorial;
	const title = chapterIn(tutorial, chapter)?.title;
	const next = chapterIn(tutorial, nextBuiltChapter(chapter, steps));
	const doneCount = countDone(progress, chapters);
	const everyChapterDone = doneCount === chapters.length;
	const onward = everyChapterDone ? TOUR_END : next ? next.purpose : TOUR_OTHERS_LEFT;
	return (
		<div ref={refs.card} className="flex flex-col items-center text-center">
			<div className="my-3">
				<BurstingTick refs={refs} size="card">
					<Check className="size-8" strokeWidth={3} />
				</BurstingTick>
			</div>
			<p ref={refs.collect(refs.words, 0)} className="mt-2 font-semibold text-lg">
				{title}: done
			</p>
			<p ref={refs.collect(refs.words, 1)} className="mt-1 text-muted-foreground text-sm">
				{onward}
			</p>
			<div
				ref={refs.collect(refs.words, 2)}
				className="mt-3 flex gap-1.5"
				role="img"
				aria-label={`${doneCount} of ${chapters.length} chapters done`}
			>
				{chapters.map(({ id }) => (
					<span
						key={id}
						ref={id === chapter ? refs.dot : undefined}
						className={cn(
							"size-2 rounded-full",
							progress.done.includes(id) ? "bg-primary" : "bg-muted-foreground/30",
						)}
					/>
				))}
			</div>
			<div className="mt-4 flex w-full justify-end gap-1">
				<Button variant="ghost" size="sm" className={FINGER_SIZED} onClick={leaveTutorialSandbox}>
					Back to the index
				</Button>
				{next !== undefined && (
					<Button size="sm" className={FINGER_SIZED} onClick={() => void carryOn()}>
						Next: {next.title}
					</Button>
				)}
			</div>
		</div>
	);
}

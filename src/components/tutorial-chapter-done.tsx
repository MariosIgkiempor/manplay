import { Check } from "lucide-react";
import { useLayoutEffect } from "react";
import { BurstingTick, useCelebrationParts } from "#/components/bursting-tick.tsx";
import { Button } from "#/components/ui/button.tsx";
import { celebrate } from "#/lib/celebrate-motion.ts";
import { CHAPTER_IDS, CHAPTERS, type ChapterId, useTutorialProgress } from "#/lib/tutorial.ts";
import { leaveTutorialSandbox } from "#/lib/tutorial-sandbox.ts";
import { nextBuiltChapter, TOUR_END, TOUR_MORE_SOON } from "#/lib/tutorial-script.ts";
import { cn } from "#/lib/utils.ts";

/**
 * The card at the end of a chapter: a tick that springs in, ripples and bursts as it lands, the
 * words rising in under it, the row of chapters with this one's dot filling, and the way on to
 * the next chapter or back to the index.
 */
export function ChapterDone({
	chapter,
	carryOn,
}: {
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
	const title = CHAPTERS.find((c) => c.id === chapter)?.title;
	const next = CHAPTERS.find((c) => c.id === nextBuiltChapter(chapter));
	const everyChapterDone = CHAPTER_IDS.every((id) => progress.done.includes(id));
	const onward = everyChapterDone ? TOUR_END : next ? next.purpose : TOUR_MORE_SOON;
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
				aria-label={`${progress.done.length} of ${CHAPTER_IDS.length} chapters done`}
			>
				{CHAPTER_IDS.map((id) => (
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
				<Button variant="ghost" size="sm" onClick={leaveTutorialSandbox}>
					Back to the index
				</Button>
				{next !== undefined && (
					<Button size="sm" onClick={() => void carryOn()}>
						Next: {next.title}
					</Button>
				)}
			</div>
		</div>
	);
}

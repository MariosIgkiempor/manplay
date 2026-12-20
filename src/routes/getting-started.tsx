import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Check, Play, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ComputerOnly } from "#/components/computer-only.tsx";
import { Page } from "#/components/page.tsx";
import { RestoreOffer } from "#/components/restore.tsx";
import { Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { landTick } from "#/lib/celebrate-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import {
	CHAPTER_IDS,
	CHAPTERS,
	type Chapter,
	type ChapterId,
	markDoneChaptersSeen,
	newlyDone,
	readTutorialProgress,
	resetTutorialProgress,
	setTutorialDismissed,
	useTutorialProgress,
} from "#/lib/tutorial.ts";
import { enterTutorialSandbox } from "#/lib/tutorial-sandbox.ts";
import { chapterIsBuilt } from "#/lib/tutorial-script.ts";
import { crossingReady, whenUncovered } from "#/lib/tutorial-transition.ts";
import { cn } from "#/lib/utils.ts";

export const Route = createFileRoute("/getting-started")({ component: GettingStartedRoute });

function GettingStartedRoute() {
	return (
		<ComputerOnly work="tutorial">
			<GettingStartedPage />
		</ComputerOnly>
	);
}

/**
 * The chapters finished since the index was last open, still shown unfinished until the cover
 * over the window has lifted; then each turns complete in turn, the next as the last one lands.
 */
function useLandingChapters() {
	const [queue, setQueue] = useState<{ waiting: ChapterId[]; landing: ChapterId | null }>(() => ({
		waiting: newlyDone(readTutorialProgress()),
		landing: null,
	}));
	const [uncovered, setUncovered] = useState(false);
	const landNext = useCallback(
		() => setQueue(({ waiting }) => ({ waiting: waiting.slice(1), landing: waiting[0] ?? null })),
		[],
	);
	useEffect(() => {
		crossingReady();
		return whenUncovered(() => {
			setUncovered(true);
			landNext();
		});
	}, [landNext]);
	useEffect(() => {
		if (uncovered && queue.landing === null && queue.waiting.length === 0) {
			markDoneChaptersSeen();
		}
	}, [uncovered, queue]);
	return { waiting: queue.waiting, landing: queue.landing, landed: landNext };
}

/**
 * The tutorial's index: each chapter, which are done, and the way into any of them. Chapters
 * finished since the index was last open tick in as it opens. Each chapter runs on a made-up
 * library, so starting one leaves the user's own untouched.
 */
function GettingStartedPage() {
	const navigate = useNavigate();
	const progress = useTutorialProgress();
	const { waiting, landing, landed } = useLandingChapters();
	const resume = CHAPTER_IDS.find((id) => chapterIsBuilt(id) && !progress.done.includes(id));
	const resumeTitle = CHAPTERS.find((c) => c.id === resume)?.title;
	return (
		<Page
			title="Getting started"
			meta={<span>{`${progress.done.length} of ${CHAPTER_IDS.length} chapters done`}</span>}
			actions={
				<>
					{progress.done.length > 0 && (
						<ConfirmButton
							variant="ghost"
							confirmLabel="Reset progress"
							consequence={`All ${CHAPTER_IDS.length} chapters start unfinished again. Your own library is not touched.`}
							onConfirm={resetTutorialProgress}
						>
							<RotateCcw />
							Reset progress
						</ConfirmButton>
					)}
					<Button
						variant="ghost"
						onClick={() => {
							setTutorialDismissed(true);
							void navigate({ to: "/" });
						}}
					>
						Hide
					</Button>
					{resume !== undefined && (
						<Button onClick={() => enterTutorialSandbox(resume)}>
							<Play />
							{progress.done.length === 0 ? "Start" : `Continue: ${resumeTitle}`}
						</Button>
					)}
				</>
			}
		>
			<RestoreOffer
				onRestore={() => void navigate({ to: "/backups/add", search: { restore: true } })}
			/>
			<Group title="Chapters" titleHidden>
				{CHAPTERS.map((chapter, index) => (
					<ChapterRow
						key={chapter.id}
						chapter={chapter}
						number={index + 1}
						done={progress.done.includes(chapter.id) && !waiting.includes(chapter.id)}
						landing={landing === chapter.id}
						landed={landed}
					/>
				))}
			</Group>
		</Page>
	);
}

function ChapterRow({
	chapter,
	number,
	done,
	landing,
	landed,
}: {
	chapter: Chapter;
	number: number;
	done: boolean;
	/** Just turned complete: its tick lands, then `landed` lets the next one go. */
	landing: boolean;
	landed: () => void;
}) {
	const tick = useRef<HTMLSpanElement>(null);
	const row = useRef<HTMLDivElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: lands once each time it turns complete
	useLayoutEffect(() => {
		if (landing && tick.current !== null && row.current !== null) {
			void landTick(tick.current, row.current).finally(landed);
		}
	}, [landing]);
	const built = chapterIsBuilt(chapter.id);
	return (
		<div ref={row} className={cn(PAGE_SIDES, "flex min-h-14 items-center gap-3 py-2")}>
			<span
				ref={tick}
				className={cn(
					"grid size-6 shrink-0 place-items-center rounded-full font-mono text-xs tabular-nums",
					done ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
				)}
			>
				{done ? <Check className="size-3.5" strokeWidth={3} /> : number}
			</span>
			<span className="min-w-0 flex-1">
				<span className="block text-sm">{chapter.title}</span>
				<span className="block text-muted-foreground text-xs">{chapter.purpose}</span>
			</span>
			{built ? (
				<Button
					variant={done ? "ghost" : "outline"}
					size="sm"
					onClick={() => enterTutorialSandbox(chapter.id)}
				>
					{done ? <RotateCcw /> : <Play />}
					{done ? "Again" : "Start"}
				</Button>
			) : (
				<span className="text-muted-foreground text-xs">Soon</span>
			)}
		</div>
	);
}

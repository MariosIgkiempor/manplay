import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Check, EyeOff, Play, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { NotOnThisDevice } from "#/components/computer-only.tsx";
import { HeaderMenu } from "#/components/header-menu.tsx";
import { Page } from "#/components/page.tsx";
import { RestoreOffer } from "#/components/restore.tsx";
import { Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { landTick } from "#/lib/celebrate-motion.ts";
import { askConfirm } from "#/lib/confirm.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import {
	type Chapter,
	type ChapterId,
	countDone,
	markDoneChaptersSeen,
	newlyDone,
	readTutorialProgress,
	resetTutorialProgress,
	setTutorialDismissed,
	useTutorialProgress,
} from "#/lib/tutorial.ts";
import { enterTutorialSandbox } from "#/lib/tutorial-sandbox.ts";
import { crossingReady, whenUncovered } from "#/lib/tutorial-transition.ts";
import { chapterIsBuilt, type Tutorial } from "#/lib/tutorials.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { useTutorial } from "#/lib/use-tutorial.ts";
import { cn } from "#/lib/utils.ts";

export const Route = createFileRoute("/getting-started")({ component: GettingStartedRoute });

function GettingStartedRoute() {
	const tutorial = useTutorial();
	return tutorial === null ? (
		<NotOnThisDevice work="tutorial" />
	) : (
		<GettingStartedPage tutorial={tutorial} />
	);
}

/**
 * The chapters finished since the index was last open, still shown unfinished until the cover
 * over the window has lifted; then each turns complete in turn, the next as the last one lands.
 */
function useLandingChapters(chapters: readonly Chapter[]) {
	const [queue, setQueue] = useState<{ waiting: ChapterId[]; landing: ChapterId | null }>(() => ({
		waiting: newlyDone(readTutorialProgress(), chapters),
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
function GettingStartedPage({ tutorial }: { tutorial: Tutorial }) {
	const { device, chapters, steps } = tutorial;
	const navigate = useNavigate();
	const progress = useTutorialProgress();
	const { waiting, landing, landed } = useLandingChapters(chapters);
	const resume = chapters.find(
		({ id }) => chapterIsBuilt(id, steps) && !progress.done.includes(id),
	);
	const doneCount = countDone(progress, chapters);
	return (
		<Page
			title="Getting started"
			meta={<span>{`${doneCount} of ${chapters.length} chapters done`}</span>}
			actions={
				<>
					<IndexActions chapterCount={chapters.length} anyDone={doneCount > 0} />
					{resume !== undefined && (
						<Button onClick={() => enterTutorialSandbox(resume.id)}>
							<Play />
							{doneCount === 0 ? "Start" : "Continue"}
							{doneCount > 0 && <span className="-ml-1 max-sm:hidden">: {resume.title}</span>}
						</Button>
					)}
				</>
			}
		>
			{device === "computer" && (
				<RestoreOffer
					onRestore={() => void navigate({ to: "/backups/add", search: { restore: true } })}
				/>
			)}
			<Group title="Chapters" titleHidden>
				{chapters.map((chapter, index) => (
					<ChapterRow
						key={chapter.id}
						chapter={chapter}
						number={index + 1}
						done={progress.done.includes(chapter.id) && !waiting.includes(chapter.id)}
						landing={landing === chapter.id}
						landed={landed}
						built={chapterIsBuilt(chapter.id, steps)}
					/>
				))}
			</Group>
		</Page>
	);
}

/** Forgetting what is done, and hiding the tutorial: in a phone's bar, behind its `⋯`. */
function IndexActions({ chapterCount, anyDone }: { chapterCount: number; anyDone: boolean }) {
	const navigate = useNavigate();
	const phone = usePhoneLayout();
	const consequence = `All ${chapterCount} chapters start unfinished again.`;
	const hide = () => {
		setTutorialDismissed(true);
		void navigate({ to: "/", state: { phoneOwnTab: true } });
	};
	if (phone) {
		const reset = async () => {
			const question = { title: "Reset progress?", lines: [consequence], confirmLabel: "Reset" };
			if (await askConfirm(question)) {
				resetTutorialProgress();
			}
		};
		return (
			<HeaderMenu
				entries={[
					anyDone && {
						label: "Reset progress",
						icon: <RotateCcw />,
						onSelect: () => void reset(),
					},
					{ label: "Hide Getting started", icon: <EyeOff />, onSelect: hide, alone: "Hide" },
				]}
			/>
		);
	}
	return (
		<>
			{anyDone && (
				<ConfirmButton
					variant="ghost"
					confirmLabel="Reset progress"
					consequence={consequence}
					onConfirm={resetTutorialProgress}
				>
					<RotateCcw />
					Reset progress
				</ConfirmButton>
			)}
			<Button variant="ghost" onClick={hide}>
				Hide
			</Button>
		</>
	);
}

function ChapterRow({
	chapter,
	number,
	done,
	landing,
	landed,
	built,
}: {
	chapter: Chapter;
	number: number;
	done: boolean;
	/** Just turned complete: its tick lands, then `landed` lets the next one go. */
	landing: boolean;
	landed: () => void;
	/** Whether it has steps yet. */
	built: boolean;
}) {
	const tick = useRef<HTMLSpanElement>(null);
	const row = useRef<HTMLDivElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: lands once each time it turns complete
	useLayoutEffect(() => {
		if (landing && tick.current !== null && row.current !== null) {
			void landTick(tick.current, row.current).finally(landed);
		}
	}, [landing]);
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

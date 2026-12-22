import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Music } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AddR2, AddTailscale, usePlaceDrafts } from "#/components/add-destination.tsx";
import { PickService } from "#/components/add-place.tsx";
import { BrandMark } from "#/components/brand-mark.tsx";
import { FormFooter } from "#/components/form-frame.tsx";
import { EmptyState, ErrorLine, ErrorState } from "#/components/page.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { CommitWatch } from "#/components/phone/commit-watch.tsx";
import { Launching } from "#/components/phone/launch-mark.tsx";
import { PhoneScreen } from "#/components/phone/phone-screen.tsx";
import { Group, Screen } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { libsyncInspect, openInApp, type SyncTarget, targetName } from "#/lib/api.ts";
import { timeAgo } from "#/lib/format.ts";
import type { DestinationService } from "#/lib/places.ts";
import { PULL_BACK, PushStage } from "#/lib/push-stage.ts";
import { LIBRARY_INSPECT_KEY, useJoinLibrary, useSyncTargets } from "#/lib/queries.ts";
import { type Picture, pictureOf } from "#/lib/screen-picture.ts";
import { useTutorialProgress } from "#/lib/tutorial.ts";
import { enterTutorialSandbox } from "#/lib/tutorial-sandbox.ts";
import { crossingReady } from "#/lib/tutorial-transition.ts";
import { useTouchSwipe } from "#/lib/use-touch-swipe.ts";
import { useTutorial } from "#/lib/use-tutorial.ts";

const TAILSCALE_APP = "tailscale://";
const TAILSCALE_STORE = "https://apps.apple.com/app/tailscale/id1470499037";

function OpenTailscale() {
	const open = useMutation({
		mutationFn: async () => {
			if (!(await openInApp(TAILSCALE_APP))) {
				await openInApp(TAILSCALE_STORE);
			}
		},
	});
	return (
		<Group title="On this phone" titleHidden rowsClassName="p-4 text-sm">
			<div className="space-y-3">
				<p>Tailscale has to be connected on this phone.</p>
				<Button variant="outline" className="h-11" onClick={() => open.mutate()}>
					Open Tailscale
				</Button>
				{open.isError && <ErrorLine>{String(open.error)}</ErrorLine>}
			</div>
		</Group>
	);
}

/** The first chapter not done yet, or the first of them all: where a new phone is shown the app. */
function useTryTutorial(): (() => void) | null {
	const tutorial = useTutorial();
	const { done } = useTutorialProgress();
	const chapters = tutorial?.chapters ?? [];
	const chapter = chapters.find(({ id }) => !done.includes(id)) ?? chapters[0];
	return chapter === undefined ? null : () => enterTutorialSandbox(chapter.id);
}

function Welcome({ onStart }: { onStart: () => void }) {
	const tryTutorial = useTryTutorial();
	// Where leaving the tutorial leads while this phone is in no library.
	useEffect(crossingReady, []);
	return (
		<main className="flex flex-1 flex-col justify-end px-4 pb-[max(env(safe-area-inset-bottom),1.5rem)]">
			{/* Where the launch screen had it, so it stays still as the words come in under it. */}
			<div className="absolute inset-0 grid place-items-center" aria-hidden="true">
				<BrandMark className="h-24" />
			</div>
			<h1 className="absolute inset-x-8 top-[calc(50%+4.5rem)] text-balance text-center font-semibold text-xl leading-snug">
				Your whole library on your phone, streamed from where you keep it.
			</h1>
			<Button className="relative h-12 w-full text-base" onClick={onStart}>
				Get started
			</Button>
			{tryTutorial !== null && (
				<Button
					variant="ghost"
					className="relative mt-2 h-12 w-full text-base"
					onClick={tryTutorial}
				>
					Try it first
				</Button>
			)}
		</main>
	);
}

function FindLibrary({ onPick }: { onPick: (service: DestinationService) => void }) {
	return (
		<Screen header={<PageHeader title="Find your library" />}>
			<Group title="Where is it?" titleHidden>
				<PickService onPick={onPick} large />
			</Group>
		</Screen>
	);
}

function AddPlace({
	service,
	drafts,
	onAdded,
}: {
	service: DestinationService;
	drafts: ReturnType<typeof usePlaceDrafts>;
	onAdded: (id: number) => void;
}) {
	return (
		<Screen header={<PageHeader title={ADD_TITLES[service]} />}>
			{service === "tailscale" ? (
				<>
					<OpenTailscale />
					<AddTailscale draft={drafts.tailscale} onAdded={onAdded} />
				</>
			) : (
				<AddR2 draft={drafts.r2} onAdded={onAdded} />
			)}
		</Screen>
	);
}

/** Who is in the library at the chosen place, and the button that joins it. */
function Join({ target }: { target: SyncTarget }) {
	const join = useJoinLibrary();
	const found = useQuery({
		queryKey: [...LIBRARY_INSPECT_KEY, target.id],
		queryFn: () => libsyncInspect(target.id),
		retry: false,
	});
	if (found.isPending) {
		return (
			<Screen header={<PageHeader title={targetName(target)} />}>
				<EmptyState kind="loading" title="Looking for your library…" />
			</Screen>
		);
	}
	if (found.isError) {
		return (
			<Screen header={<PageHeader title={targetName(target)} record="bad" />}>
				<ErrorState
					what="this place"
					error={String(found.error)}
					onRetry={() => void found.refetch()}
				/>
			</Screen>
		);
	}
	if (found.data === null) {
		return (
			<Screen header={<PageHeader title="No library here" record="blank" />}>
				<EmptyState
					icon={<Music />}
					title="Share your library from a computer first"
					action={
						<Button
							className="h-11"
							disabled={found.isFetching}
							onClick={() => void found.refetch()}
						>
							{found.isFetching ? "Looking…" : "Look again"}
						</Button>
					}
				>
					On the computer, open Remote Library, press Start a library and choose this same folder.
				</EmptyState>
			</Screen>
		);
	}
	const library = found.data;
	return (
		<Screen header={<PageHeader title={library.name} />}>
			<Group title="Who is in it">
				{library.members.map((member) => (
					<div
						key={`${member.name}-${member.lastSeen}`}
						className="flex min-h-11 items-center justify-between gap-3 px-4 py-2.5 text-sm"
					>
						<span className="truncate">{member.name}</span>
						<span className="shrink-0 text-muted-foreground">{timeAgo(member.lastSeen)}</span>
					</div>
				))}
			</Group>
			<FormFooter status={join.isError ? String(join.error) : undefined} warn>
				<Button
					className="h-11 text-base"
					disabled={join.isPending}
					onClick={() => join.mutate({ place: { kind: "target", target }, choice: "merge" })}
				>
					{join.isPending ? "Joining…" : "Join this library"}
				</Button>
			</FormFooter>
		</Screen>
	);
}

type Step =
	| { kind: "welcome" }
	| { kind: "pick" }
	| { kind: "add"; service: DestinationService }
	| { kind: "join"; targetId: number };
/** The steps taken, the one in view last. */
type Steps = readonly [Step, ...Step[]];

const ADD_TITLES: Record<DestinationService, string> = {
	tailscale: "Pick the folder",
	r2: "Your R2 bucket",
};

/** What the way back to `step` is called. */
function backLabel(step: Step | undefined): string {
	switch (step?.kind) {
		case "welcome":
			return "Welcome";
		case "pick":
			return "Find your library";
		case "add":
			return ADD_TITLES[step.service];
		default:
			return "Back";
	}
}

/** Draws the last of `steps`, pushed in over the one before it and pulled back off it. */
function StepScreen({
	steps,
	onBack,
	children,
}: {
	steps: Steps;
	onBack: () => void;
	children: ReactNode;
}) {
	const stage = useRef<HTMLDivElement>(null);
	const screen = useRef<HTMLElement>(null);
	const [pushes] = useState(() => new PushStage(() => stage.current));
	const pulling = useRef(false);
	/** How each step before the one in view looked. */
	const behind = useRef<Picture[]>([]);
	const drawn = useRef<{ depth: number; left: Picture | null; pulled: boolean }>({
		depth: steps.length,
		left: null,
		pulled: false,
	});
	const canGoBack = steps.length > 1;
	useTouchSwipe(stage, {
		ways: ["right"],
		distance: PULL_BACK,
		edge: "only",
		enabled: canGoBack,
		onMove: (_axis, offset) => {
			if (screen.current && !pulling.current) {
				pulling.current = true;
				pushes.grab(screen.current, behind.current[steps.length - 2] ?? null);
			}
			pushes.pullTo(offset);
		},
		onRelease: (verdict) => {
			pulling.current = false;
			if (verdict.result === "commit") {
				pushes.takeAway(onBack);
			} else {
				pushes.putBack();
			}
		},
	});
	return (
		<CommitWatch
			on={[steps]}
			before={() => {
				const pulled = pushes.settle();
				const left = screen.current && pictureOf(screen.current);
				drawn.current = { ...drawn.current, left, pulled };
			}}
			after={() => {
				const { depth, left, pulled } = drawn.current;
				drawn.current.depth = steps.length;
				const deeper = steps.length > depth;
				behind.current = behind.current.slice(0, deeper ? depth - 1 : steps.length - 1);
				if (!(left && screen.current)) {
					return;
				}
				if (deeper) {
					behind.current[depth - 1] = left;
					pushes.push(screen.current, left);
				} else if (!pulled) {
					pushes.pop(left, screen.current);
				}
			}}
		>
			<div ref={stage} className="relative min-h-0 flex-1 overflow-hidden">
				<PhoneScreen
					key={steps.length}
					ref={screen}
					showing={steps.length}
					back={canGoBack ? { label: backLabel(steps.at(-2)), go: onBack } : null}
					onTools={() => undefined}
					// No tabs under it here, so a form's foot clears the home indicator itself.
					className="[&_main>div:last-child]:pb-[max(0px,calc(env(safe-area-inset-bottom)-var(--keyboard,0px)))]"
				>
					{children}
				</PhoneScreen>
			</div>
		</CommitWatch>
	);
}

/**
 * The first run on a device without a library folder: where the shared library is, then who is in
 * it, then Join. Such a device never starts a library.
 */
export function PhoneSetup() {
	const targets = useSyncTargets();
	if (targets.isPending) {
		return <Launching />;
	}
	if (targets.isError) {
		return (
			<main className="grid min-h-0 flex-1 place-items-center bg-canvas">
				<ErrorState
					what="what is set up here"
					error={String(targets.error)}
					onRetry={() => void targets.refetch()}
				/>
			</main>
		);
	}
	return <SetupSteps targets={targets.data} />;
}

function SetupSteps({ targets }: { targets: readonly SyncTarget[] }) {
	const queryClient = useQueryClient();
	const [steps, setSteps] = useState<Steps>(() => {
		// Set up before but never joined (the app was closed in between): goes on from there.
		const last = targets.at(-1);
		return last
			? [{ kind: "welcome" }, { kind: "pick" }, { kind: "join", targetId: last.id }]
			: [{ kind: "welcome" }];
	});
	// Kept here, over the steps, for coming back to one.
	const drafts = usePlaceDrafts();
	const go = (next: Step) => setSteps((taken) => [...taken, next]);
	const back = () =>
		setSteps(([first, ...taken]) => [first, ...taken.slice(0, Math.max(0, taken.length - 1))]);
	const added = async (targetId: number) => {
		await queryClient.invalidateQueries({ queryKey: ["sync-targets"] });
		go({ kind: "join", targetId });
	};
	const step = steps.at(-1) ?? steps[0];
	const target = step.kind === "join" ? targets.find((t) => t.id === step.targetId) : undefined;
	return (
		<div className="flex min-h-0 flex-1 flex-col bg-canvas pb-[var(--keyboard,0px)]">
			<StepScreen steps={steps} onBack={back}>
				{step.kind === "welcome" && <Welcome onStart={() => go({ kind: "pick" })} />}
				{step.kind === "pick" && <FindLibrary onPick={(service) => go({ kind: "add", service })} />}
				{step.kind === "add" && (
					<AddPlace service={step.service} drafts={drafts} onAdded={(id) => void added(id)} />
				)}
				{target && <Join target={target} />}
			</StepScreen>
		</div>
	);
}

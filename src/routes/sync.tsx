import { createFileRoute } from "@tanstack/react-router";
import {
	CircleCheck,
	CloudUpload,
	History,
	RefreshCw,
	ScrollText,
	TriangleAlert,
	UserRoundPen,
	Users,
} from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { JobPills } from "#/components/job-pills.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { ErrorLine, Page } from "#/components/page.tsx";
import { PhoneLink } from "#/components/phone/phone-rows.tsx";
import { NotSetUp } from "#/components/remote-library.tsx";
import { Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { SpinningRecord } from "#/components/vinyl/states.tsx";
import { useJobs } from "#/context/jobs-context.ts";
import { describeError } from "#/lib/errors.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import {
	useLibraryHome,
	useLibrarySyncStatus,
	useRecentlyDeletedCount,
	useUnsentChanges,
} from "#/lib/queries.ts";
import { lastSyncText, type SendingState, sendingState } from "#/lib/remote-library.ts";
import { useRemoteLibrary, useWaitingCount } from "#/lib/use-remote-library.ts";
import { useSyncNow } from "#/lib/use-sync-now.ts";
import { cn } from "#/lib/utils.ts";

export const Route = createFileRoute("/sync")({ component: SyncPage });

/** How long the button says that it has synced. */
const DONE_SHOWN_MS = 2000;

const STATE_ICON: Record<SendingState["kind"], { icon: ReactNode; className: string }> = {
	syncing: { icon: <SpinningRecord className="size-5" />, className: "text-primary" },
	failed: { icon: <TriangleAlert />, className: "text-destructive" },
	unsent: { icon: <CloudUpload />, className: "text-primary" },
	waiting: { icon: <UserRoundPen />, className: "text-warning" },
	sent: { icon: <CircleCheck />, className: "text-success" },
};

function stateTitle(state: SendingState): string {
	switch (state.kind) {
		case "syncing":
			return "Syncing…";
		case "failed":
			return "Could not sync";
		case "unsent":
			return `${state.changes.toLocaleString()} ${state.changes === 1 ? "change" : "changes"} waiting to be sent`;
		case "waiting":
			return "Waiting for you";
		case "sent":
			return "Everything is sent";
	}
}

function Why({ message }: { message: string }) {
	const { title, detail } = describeError(message);
	return (
		<p className="text-muted-foreground text-sm">
			{detail === null ? title : `${title}. ${detail}`}
		</p>
	);
}

/** Whether what was changed here has reached the others, and the button that syncs now. */
function SendingGroup() {
	const home = useLibraryHome();
	const status = useLibrarySyncStatus();
	const unsentRead = useUnsentChanges();
	const waiting = useWaitingCount() ?? 0;
	const { start, state: syncNow, pending, error, reset } = useSyncNow();
	const done = syncNow.phase === "done";
	useEffect(() => {
		if (!done) {
			return;
		}
		const timer = setTimeout(reset, DONE_SHOWN_MS);
		return () => clearTimeout(timer);
	}, [done, reset]);
	return (
		<Group>
			<Loaded
				queries={[home, status, unsentRead]}
				what="the Remote Library"
				placeholder={<SendingPlaceholder />}
			>
				{(_, { last, hold }, unsent) => {
					const state = sendingState({ syncing: pending, unsent, last, waiting });
					const { icon, className } = STATE_ICON[state.kind];
					return (
						<div className={cn(PAGE_SIDES, "space-y-4 py-4")}>
							<div className="flex items-start gap-3" aria-live="polite">
								<span className={cn("mt-0.5 size-5 [&_svg]:size-5", className)}>{icon}</span>
								<div className="min-w-0 flex-1 space-y-0.5">
									<p className="font-medium text-base">{stateTitle(state)}</p>
									{state.kind === "failed" && <Why message={state.message} />}
									{hold !== null && (
										<p className="text-sm">
											Nothing more arrives until you answer what waits for you.
										</p>
									)}
									<p className="text-muted-foreground text-sm">{lastSyncText(last)}</p>
								</div>
							</div>
							<Button
								variant="outline"
								className="h-11 w-full"
								disabled={pending}
								onClick={() => void start(last)}
							>
								{done ? <CircleCheck className="text-success" /> : <RefreshCw />}
								{pending ? "Syncing…" : done ? "Synced" : "Sync now"}
							</Button>
							{error !== null && state.kind !== "failed" && <ErrorLine>{String(error)}</ErrorLine>}
						</div>
					);
				}}
			</Loaded>
		</Group>
	);
}

/** The shape of `SendingGroup` while it is read: a line, when it was, and the button. */
function SendingPlaceholder() {
	return (
		<div
			aria-hidden
			className={cn(PAGE_SIDES, "animate-pulse space-y-4 py-4 motion-reduce:animate-none")}
		>
			<div className="flex items-start gap-3">
				<div className="mt-0.5 size-5 rounded-full bg-muted" />
				<div className="flex-1">
					<div className="flex h-6 items-center">
						<div className="h-3.5 w-1/2 rounded bg-muted" />
					</div>
					<div className="mt-0.5 flex h-5 items-center">
						<div className="h-3 w-2/5 rounded bg-muted/70" />
					</div>
				</div>
			</div>
			<div className="h-11 rounded-lg bg-muted" />
		</div>
	);
}

function PlacesGroup({ libraryName }: { libraryName: string | undefined }) {
	const waiting = useWaitingCount();
	const deleted = useRecentlyDeletedCount();
	return (
		<>
			<Group>
				<PhoneLink
					to="/remote"
					icon={<UserRoundPen />}
					label="Waiting for you"
					trailing={waiting === 0 ? "Nothing" : waiting?.toLocaleString()}
					tone={waiting ? "warn" : "ok"}
				/>
			</Group>
			<Group>
				<PhoneLink to="/history" icon={<ScrollText />} label="History" tone="cut" />
				<PhoneLink
					to="/deleted"
					icon={<History />}
					label="Recently deleted"
					trailing={deleted || undefined}
					tone="gear"
				/>
			</Group>
			<Group>
				<PhoneLink
					to="/remote"
					search={{ tab: "settings" }}
					icon={<Users />}
					label="Remote Library"
					trailing={libraryName}
					tone="plain"
				/>
			</Group>
		</>
	);
}

/**
 * How the Remote Library stands on a phone, in place of a computer's status bar, and the one way
 * to each of its pages: what waits for an answer, what happened, and the library itself.
 */
function SyncPage() {
	const { jobs } = useJobs();
	const library = useRemoteLibrary();
	if (library === null) {
		return <NotSetUp />;
	}
	return (
		<Page title="Sync">
			<SendingGroup />
			{jobs.running.size > 0 && (
				<Group title="Running">
					<div className={cn(PAGE_SIDES, "flex min-h-12 items-center")}>
						<JobPills />
					</div>
				</Group>
			)}
			<PlacesGroup libraryName={library?.name} />
		</Page>
	);
}

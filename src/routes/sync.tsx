import { createFileRoute } from "@tanstack/react-router";
import {
	ArrowDownToLine,
	History,
	RefreshCw,
	ScrollText,
	TriangleAlert,
	Users,
} from "lucide-react";
import { JobPills } from "#/components/job-pills.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { ErrorLine, Page } from "#/components/page.tsx";
import { PhoneLink } from "#/components/phone/phone-rows.tsx";
import { Group } from "#/components/screen.tsx";
import { StatusNotices } from "#/components/status-notices.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useJobs } from "#/context/jobs-context.ts";
import { describeError } from "#/lib/errors.ts";
import { timeAgo } from "#/lib/format.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import {
	useClashes,
	useFileRemovals,
	useLibrarySyncStatus,
	useRecentlyDeletedCount,
	useSyncLibraryNow,
	useUnsentChanges,
} from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

export const Route = createFileRoute("/sync")({ component: SyncPage });

function waitingText(unsent: number): string {
	if (unsent === 0) {
		return "Everything you changed here is in the Remote Library.";
	}
	return `${unsent.toLocaleString()} ${unsent === 1 ? "change is" : "changes are"} waiting to be sent.`;
}

function lastSyncText(last: { at: number; error: string | null } | null): string {
	if (last === null) {
		return "Not synced yet";
	}
	return `${last.error === null ? "Synced" : "Tried"} ${timeAgo(last.at)}`;
}

/** What waits to be sent, how the last sync went, and the button that syncs now. */
function SharedLibraryRows() {
	const status = useLibrarySyncStatus();
	const unsentRead = useUnsentChanges();
	const syncNow = useSyncLibraryNow();
	return (
		<Group title="Remote Library">
			<Loaded
				queries={[status, unsentRead]}
				what="the Remote Library"
				placeholder={<ListPlaceholder rows={1} />}
			>
				{({ last }, unsent) => {
					const problem = last?.error ? describeError(last.error) : null;
					return (
						<div className={cn(PAGE_SIDES, "space-y-3 py-3")}>
							<p className="text-sm">{waitingText(unsent)}</p>
							<div className="flex items-center justify-between gap-3">
								<span className="text-muted-foreground text-sm">{lastSyncText(last)}</span>
								<Button
									variant="outline"
									className="h-11"
									disabled={syncNow.isPending}
									onClick={() => syncNow.mutate()}
								>
									<RefreshCw /> Sync now
								</Button>
							</div>
							{problem && (
								<div>
									<ErrorLine>{problem.title}</ErrorLine>
									{problem.detail && (
										<p className="text-muted-foreground text-sm">{problem.detail}</p>
									)}
								</div>
							)}
							{syncNow.isError && <ErrorLine>{String(syncNow.error)}</ErrorLine>}
						</div>
					);
				}}
			</Loaded>
		</Group>
	);
}

/** What came from other devices, and what waits for an answer. */
function ChangeRows() {
	const clashes = useClashes().data?.length ?? 0;
	const deleted = useRecentlyDeletedCount();
	const heldDeletes = useLibrarySyncStatus().data?.hold?.count ?? 0;
	const removals = useFileRemovals().data?.length ?? 0;
	return (
		<Group title="What changed">
			{clashes > 0 && (
				<PhoneLink
					to="/remote"
					icon={<TriangleAlert className="text-warning" />}
					label="Clashes"
					trailing={clashes}
				/>
			)}
			<PhoneLink to="/remote" icon={<Users />} label="Remote Library" />
			<PhoneLink
				to="/changes"
				icon={<ArrowDownToLine />}
				label="From other devices"
				trailing={heldDeletes + removals || undefined}
			/>
			<PhoneLink to="/history" icon={<ScrollText />} label="History" />
			<PhoneLink
				to="/deleted"
				icon={<History />}
				label="Recently deleted"
				trailing={deleted || undefined}
			/>
		</Group>
	);
}

/** How the Remote Library stands on a phone, in place of a computer's status bar. */
function SyncPage() {
	const { jobs } = useJobs();
	return (
		<Page title="Sync">
			<SharedLibraryRows />
			{jobs.running.size > 0 && (
				<Group title="Running">
					<div className={cn(PAGE_SIDES, "flex min-h-12 items-center")}>
						<JobPills />
					</div>
				</Group>
			)}
			<div
				className={cn(
					PAGE_SIDES,
					"flex flex-wrap gap-2 border-hairline border-b py-3 text-sm empty:hidden [&>button]:min-h-11 [&>button]:bg-warning/10 [&>button]:px-3",
				)}
			>
				<StatusNotices />
			</div>
			<ChangeRows />
		</Page>
	);
}

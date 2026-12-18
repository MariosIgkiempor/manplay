import { useJobs } from "#/context/jobs-context.ts";
import type { LibraryHome, SyncTarget } from "#/lib/api.ts";
import { syncJobId } from "#/lib/jobs.ts";
import { homeLabel, homePlace } from "#/lib/library-place.ts";
import {
	type LibraryPlace,
	useClashes,
	useFileRemovals,
	useLibraryHome,
	useLibrarySyncStatus,
	useSyncScans,
	useSyncTargets,
} from "#/lib/queries.ts";
import { type RemoteState, remoteState } from "#/lib/remote-library.ts";
import { destinationStatus } from "#/lib/sync-status.ts";

/** The Remote Library this device is in. */
export interface JoinedLibrary {
	home: Exclude<LibraryHome, { kind: "none" }>;
	name: string;
	/** Null while the folder it is on is not in the list of targets. */
	place: LibraryPlace | null;
}

export function joinedLibrary(
	home: LibraryHome,
	targets: readonly SyncTarget[],
): JoinedLibrary | null {
	const name = homeLabel(home, targets);
	return home.kind === "none" || name === null
		? null
		: { home, name, place: homePlace(home, targets) };
}

/** The Remote Library this device is in: null outside one, undefined until that is read. */
export function useRemoteLibrary(): JoinedLibrary | null | undefined {
	const home = useLibraryHome().data;
	const targets = useSyncTargets().data;
	return home === undefined || targets === undefined ? undefined : joinedLibrary(home, targets);
}

/** How the Remote Library stands now. Only means something inside one. */
export function useRemoteState(): RemoteState {
	const home = useLibraryHome().data;
	const targetId = home?.kind === "target" ? home.targetId : null;
	const status = useLibrarySyncStatus().data;
	const scans = useSyncScans().data;
	const removals = useFileRemovals().data?.length ?? 0;
	const clashes = useClashes().data?.length ?? 0;
	// Both a sync someone started and the songs going on their own.
	const { running } = useJobs().jobs;
	const run = targetId === null ? undefined : running.get(syncJobId(targetId));
	return remoteState({
		run: run ? { done: run.done, total: run.total } : null,
		status,
		files: targetId === null ? null : destinationStatus(scans, targetId, status?.auto === false),
		waiting: { removals, heldDeletes: status?.hold?.count ?? 0, clashes },
	});
}

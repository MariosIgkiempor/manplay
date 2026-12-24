import { useSubtagClashCount } from "#/components/subtag-clashes.tsx";
import { useJobs } from "#/context/jobs-context.ts";
import type { LibraryHome, SyncTarget } from "#/lib/api.ts";
import { syncJobId } from "#/lib/jobs.ts";
import { homeLabel, homePlace } from "#/lib/library-place.ts";
import {
	type LibraryPlace,
	useClashes,
	useDevice,
	useDifferingCues,
	useFileRemovals,
	useLibraryHome,
	useLibrarySyncStatus,
	useSharingOn,
	useSyncScans,
	useSyncTargets,
} from "#/lib/queries.ts";
import {
	needsYouCount,
	type RemoteFacts,
	type RemoteState,
	remoteState,
} from "#/lib/remote-library.ts";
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
	return remoteState(useRemoteFacts());
}

/**
 * How many things wait for an answer, as the phone counts them: the library's and the songs' own.
 * Undefined until all of them are read, so the count never climbs while it is looked at.
 */
export function useWaitingCount(): number | undefined {
	const needsYou = needsYouCount(useRemoteFacts());
	const differingCues = useDifferingCues().data?.length;
	const subtagClashes = useSubtagClashCount();
	const reads = [useLibrarySyncStatus(), useFileRemovals(), useClashes()];
	return differingCues === undefined || reads.some((read) => read.data === undefined)
		? undefined
		: needsYou + differingCues + subtagClashes;
}

/** How many deletions and removed songs wait to be let through or kept; none outside a library. */
export function useHeldCount(): number {
	const deletions = useLibrarySyncStatus().data?.hold?.count ?? 0;
	const removals = useFileRemovals().data?.length ?? 0;
	return useSharingOn() ? deletions + removals : 0;
}

/** Everything known of the Remote Library this device is in, as `remoteState` reads it. */
export function useRemoteFacts(): RemoteFacts {
	const home = useLibraryHome().data;
	const targetId = home?.kind === "target" ? home.targetId : null;
	const { songs } = useDevice();
	const status = useLibrarySyncStatus().data;
	const scans = useSyncScans().data;
	const removals = useFileRemovals().data?.length ?? 0;
	const clashes = useClashes().data?.length ?? 0;
	// Both a sync someone started and the songs going on their own.
	const { running } = useJobs().jobs;
	const run = targetId === null ? undefined : running.get(syncJobId(targetId));
	return {
		run: run ? { done: run.done, total: run.total } : null,
		status,
		// A device that streams its songs has no files to compare, so none of them can need it.
		files:
			targetId === null || songs === "streamed"
				? null
				: destinationStatus(scans, targetId, status?.auto === false),
		waiting: { removals, heldDeletes: status?.hold?.count ?? 0, clashes },
	};
}

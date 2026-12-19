import { useJobs } from "#/context/jobs-context.ts";
import type { LibraryHome, SyncTarget } from "#/lib/api.ts";
import { syncJobId } from "#/lib/jobs.ts";
import { homeLabel, homePlace } from "#/lib/library-place.ts";
import {
	type LibraryPlace,
	useClashes,
	useDevice,
	useFileRemovals,
	useLibraryHome,
	useLibrarySyncStatus,
	useSyncScans,
	useSyncTargets,
} from "#/lib/queries.ts";
import { type RemoteFacts, type RemoteState, remoteState } from "#/lib/remote-library.ts";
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

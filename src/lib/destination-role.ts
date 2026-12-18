import type { SyncTarget } from "#/lib/api.ts";

/**
 * The destinations a sync the user starts goes to: the Remote Library. A Backup copies on its
 * own, and nothing runs on a destination the user has not said the use of.
 */
export function syncedByHand<T extends Pick<SyncTarget, "role">>(targets: readonly T[]): T[] {
	return targets.filter((t) => t.role === "remoteLibrary");
}

/** The destinations the library's songs go to: the Remote Library and every Backup. */
export function holdingSongs<T extends Pick<SyncTarget, "role">>(targets: readonly T[]): T[] {
	return targets.filter((t) => t.role !== null);
}

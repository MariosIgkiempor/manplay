import type { SyncTarget } from "#/lib/api.ts";

/** The destinations the library's songs go to: the Remote Library and every Backup. */
export function holdingSongs<T extends Pick<SyncTarget, "role">>(targets: readonly T[]): T[] {
	return targets.filter((t) => t.role !== null);
}

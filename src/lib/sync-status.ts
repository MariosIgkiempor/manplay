import type { ScanStatus } from "#/lib/api.ts";

/** Where a destination's background read stands, as its sidebar row shows it. */
export type DestinationStatus =
	| { kind: "scanning" }
	/** Queued, and never read yet. */
	| { kind: "waiting" }
	| { kind: "error"; message: string }
	| { kind: "upToDate" }
	/** The Remote Library, with files that wait for a person. */
	| { kind: "needsYou"; files: number }
	/** The Remote Library, with changes that sync on their own and nothing to decide. */
	| { kind: "onTheirOwn"; files: number }
	| { kind: "changes"; toPull: number; toPush: number };

/**
 * One destination's status from the background reads; null when nothing is known about it. While
 * syncing is `paused` on this device, the Remote Library waits for Sync like any destination.
 */
export function destinationStatus(
	status: ScanStatus | undefined,
	targetId: number,
	paused = false,
): DestinationStatus | null {
	if (status === undefined) {
		return null;
	}
	if (status.scanning === targetId) {
		return { kind: "scanning" };
	}
	const scan = status.scans.find((s) => s.targetId === targetId);
	if (scan === undefined) {
		return status.queued.includes(targetId) ? { kind: "waiting" } : null;
	}
	if (scan.error !== null) {
		return { kind: "error", message: scan.error };
	}
	if (scan.toPull + scan.toPush === 0) {
		return { kind: "upToDate" };
	}
	if (scan.needsYou !== null && !paused) {
		return scan.needsYou > 0
			? { kind: "needsYou", files: scan.needsYou }
			: { kind: "onTheirOwn", files: scan.toPull + scan.toPush };
	}
	return { kind: "changes", toPull: scan.toPull, toPush: scan.toPush };
}

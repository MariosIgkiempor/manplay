import { useActionState } from "#/lib/action-state.ts";
import { type LastLibrarySync, libsyncSyncNow, onLibrarySynced } from "#/lib/api.ts";
import { feel } from "#/lib/haptics.ts";

type Milliseconds = number;

/** The backend drops a sync asked for this soon after the last one (`libsync::auto::MIN_GAP`). */
const BETWEEN_SYNCS: Milliseconds = 11_000;
const LONGEST_SYNC: Milliseconds = 120_000;

const wait = (ms: Milliseconds) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Asks for a sync and ends once it has, as the backend only answers that it heard. */
async function syncAndWait(last: LastLibrarySync | null): Promise<void> {
	const sinceLast = last === null ? BETWEEN_SYNCS : Math.max(0, Date.now() - last.at * 1000);
	await wait(Math.max(0, BETWEEN_SYNCS - sinceLast));
	let heard: (synced: LastLibrarySync) => void = () => undefined;
	const ended = new Promise<LastLibrarySync>((resolve) => {
		heard = resolve;
	});
	const stopListening = await onLibrarySynced(heard);
	try {
		await libsyncSyncNow();
		const synced = await Promise.race([ended, wait(LONGEST_SYNC)]);
		if (!synced) {
			throw new Error("The sync is taking long. It goes on by itself.");
		}
		if (synced.error !== null) {
			throw new Error(synced.error);
		}
	} finally {
		stopListening();
	}
}

/** Sync now, pending until the sync it started has ended. */
export function useSyncNow() {
	return useActionState(syncAndWait, {
		onDone: () => feel("done"),
		onFailed: () => feel("failed"),
	});
}

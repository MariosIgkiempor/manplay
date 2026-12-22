import type { UndoEntry } from "#/context/undo-context.ts";
import {
	addToPlaylist,
	deletePlaylist,
	moveInPlaylist,
	type PreviousCover,
	removeFromPlaylist,
	type TagPreview,
	type Track,
	tagsRestoreCovers,
	tagsWriteMany,
	tagTracks,
	untagTrack,
} from "#/lib/api.ts";
import { bumpArt } from "#/lib/art-version.ts";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Puts back the tag values a write replaced, song by song. `null` when nothing changed. */
export function undoTagWrite(before: TagPreview): UndoEntry | null {
	if (before.files.length === 0) {
		return null;
	}
	const items = before.files.map((f) => ({
		path: f.path,
		edits: Object.fromEntries(f.changes.map((c) => [c.field, c.from ?? ""])),
	}));
	return {
		label: `edit to ${count(items.length, "song", "songs")}`,
		run: async () => {
			const report = await tagsWriteMany(items);
			if (report.failed.length > 0) {
				throw new Error(report.failed[0]?.error ?? "write failed");
			}
		},
	};
}

/** Puts back the covers a cover change replaced. `null` when no song was rewritten. */
export function undoCoverChange(previous: readonly PreviousCover[]): UndoEntry | null {
	if (previous.length === 0) {
		return null;
	}
	return {
		label: `cover change on ${count(previous.length, "song", "songs")}`,
		run: async () => {
			const report = await tagsRestoreCovers(previous);
			bumpArt();
			if (report.failed.length > 0) {
				throw new Error(report.failed[0]?.error ?? "could not restore the cover");
			}
		},
	};
}

/** Takes `trackIds` back out of a playlist, or deletes the playlist if the add created it. */
export function undoAddToPlaylist(
	playlistId: number,
	name: string,
	trackIds: number[],
	created: boolean,
): UndoEntry | null {
	if (trackIds.length === 0) {
		return null;
	}
	return {
		label: `adding ${count(trackIds.length, "song", "songs")} to “${name}”`,
		run: async () => {
			if (created) {
				await deletePlaylist(playlistId);
				return;
			}
			for (const id of trackIds) {
				await removeFromPlaylist(playlistId, id);
			}
		},
	};
}

/** Adds removed songs back to the playlist (they land at the end). `null` when none were. */
export function undoRemoveFromPlaylist(
	playlistId: number,
	name: string,
	trackIds: readonly number[],
): UndoEntry | null {
	if (trackIds.length === 0) {
		return null;
	}
	return {
		label: `removing ${count(trackIds.length, "song", "songs")} from “${name}”`,
		run: () => addToPlaylist(playlistId, [...trackIds]),
	};
}

/**
 * Puts the songs moved within a playlist back where they were in `before`, its order then: each
 * behind the song it followed, so only the moved ones are written again. `null` when none moved.
 */
export function undoMoveInPlaylist(
	playlistId: number,
	name: string,
	before: readonly number[],
	moved: readonly number[],
): UndoEntry | null {
	const back = before.flatMap((id, at) =>
		moved.includes(id) ? [{ id, after: before[at - 1] ?? null }] : [],
	);
	if (back.length === 0) {
		return null;
	}
	return {
		label: `moving ${count(back.length, "song", "songs")} in “${name}”`,
		run: async () => {
			// In the old order, so the song each goes behind is already back in its place.
			for (const { id, after } of back) {
				await moveInPlaylist(playlistId, [id], after);
			}
		},
	};
}

/**
 * Puts a song moved within Up next back at `from`, its place in the queue before, or as near as
 * the queue now allows: still among the waiting songs. Nothing happens once it has played or left.
 */
export function undoMoveInQueue(
	song: Track,
	from: number,
	now: () => { queue: readonly Track[]; index: number },
	move: (at: number, to: number) => void,
): UndoEntry {
	return {
		label: `moving “${song.title}” in Up next`,
		run: () => {
			const { queue, index } = now();
			const at = queue.findIndex((waiting, place) => place > index && waiting.id === song.id);
			if (at !== -1) {
				move(at, Math.min(Math.max(from, index + 1), queue.length - 1));
			}
			return Promise.resolve();
		},
	};
}

/** A tag taken off one song: the exact tag, which may sit below the one the user picked. */
export interface RemovedTag {
	name: string;
	trackId: number;
}

/**
 * Removes a library tag from the songs it was just applied to, and puts back the subtags of a
 * one-of tag it took off them (`takenOff`).
 */
export function undoTagTracks(
	name: string,
	trackIds: number[],
	takenOff: readonly RemovedTag[] = [],
): UndoEntry | null {
	if (trackIds.length === 0 && takenOff.length === 0) {
		return null;
	}
	const songs = new Set([...trackIds, ...takenOff.map((t) => t.trackId)]).size;
	return {
		label: `tagging ${count(songs, "song", "songs")} “${name}”`,
		run: async () => {
			for (const id of trackIds) {
				await untagTrack(name, id);
			}
			await putBack(takenOff);
		},
	};
}

/** Tags songs again as they were, without one-of tags taking anything off. */
async function putBack(removed: readonly RemovedTag[]) {
	for (const { name, trackId } of removed) {
		await tagTracks(name, [trackId], { keepOthers: true });
	}
}

export function undoUntag(name: string, trackId: number): UndoEntry {
	return {
		label: `taking off “${name}”`,
		run: () => putBack([{ name, trackId }]),
	};
}

/** Puts back tags taken off songs under `label` (the tag the user picked). `null` when none were. */
export function undoUntagTracks(label: string, removed: readonly RemovedTag[]): UndoEntry | null {
	if (removed.length === 0) {
		return null;
	}
	const songs = new Set(removed.map((r) => r.trackId)).size;
	return {
		label: `taking “${label}” off ${count(songs, "song", "songs")}`,
		run: () => putBack(removed),
	};
}

/** Puts the songs taken out of Up next back after the playing one. `null` when none waited. */
export function undoClearUpNext(
	cleared: readonly Track[],
	playNext: (songs: readonly Track[]) => void,
): UndoEntry | null {
	if (cleared.length === 0) {
		return null;
	}
	return {
		label: `clearing ${count(cleared.length, "song", "songs")} from Up next`,
		run: async () => playNext(cleared),
	};
}

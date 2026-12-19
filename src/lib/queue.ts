/**
 * The play queue's edits: songs slotted in right after the playing one, or added at the end. A
 * song already waiting later in the queue moves rather than playing twice.
 */

interface Identified {
	id: number;
}

/** `queue` with `songs` right after position `index`, the playing song. */
export function withNext<T extends Identified>(
	queue: readonly T[],
	index: number,
	songs: readonly T[],
): T[] {
	const ids = new Set(songs.map((s) => s.id));
	const head = queue.slice(0, index + 1);
	const tail = queue.slice(index + 1).filter((t) => !ids.has(t.id));
	return [...head, ...songs.filter((s) => !head.some((h) => h.id === s.id)), ...tail];
}

/** `queue` with `songs` at the end, after position `index`, the playing song. */
export function withAdded<T extends Identified>(
	queue: readonly T[],
	index: number,
	songs: readonly T[],
): T[] {
	const ids = new Set(songs.map((s) => s.id));
	const head = queue.slice(0, index + 1);
	const tail = queue.slice(index + 1).filter((t) => !ids.has(t.id));
	return [...head, ...tail, ...songs.filter((s) => !head.some((h) => h.id === s.id))];
}

/** A queue and the position of the playing song in it. */
export interface Placed<T> {
	queue: readonly T[];
	index: number;
}

/**
 * The playing song first and every other song after it in random order: what shuffle plays.
 * `random` gives numbers in [0, 1), like `Math.random`.
 */
export function shuffled<T>(queue: readonly T[], index: number, random: () => number): Placed<T> {
	const playing = queue[index];
	if (playing === undefined) {
		return { queue, index };
	}
	const rest = queue.filter((_, at) => at !== index);
	for (let at = rest.length - 1; at > 0; at--) {
		const pick = Math.floor(random() * (at + 1));
		const held = rest[at] as T;
		rest[at] = rest[pick] as T;
		rest[pick] = held;
	}
	return { queue: [playing, ...rest], index: 0 };
}

/**
 * The songs of a shuffled `queue` put back in the order of `source`, the queue before it was
 * shuffled; the playing song goes on playing. Songs added since (not in `source`) wait right after
 * it. A playing song that is not in `source` comes first, with the added songs, so every song of
 * `source` is still to come. Songs taken out of the queue stay out.
 */
export function unshuffled<T extends Identified>(
	queue: readonly T[],
	index: number,
	source: readonly Identified[],
): Placed<T> {
	const playing = queue[index];
	if (playing === undefined) {
		return { queue, index };
	}
	const rank = new Map<number, number>();
	source.forEach((song, at) => {
		if (!rank.has(song.id)) {
			rank.set(song.id, at);
		}
	});
	const others = queue.filter((_, at) => at !== index);
	const added = others.filter((song) => !rank.has(song.id));
	const known = others
		.filter((song) => rank.has(song.id))
		.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
	const playingRank = rank.get(playing.id);
	if (playingRank === undefined) {
		return { queue: [playing, ...added, ...known], index: 0 };
	}
	const before = known.filter((song) => (rank.get(song.id) ?? 0) < playingRank);
	const after = known.filter((song) => (rank.get(song.id) ?? 0) >= playingRank);
	return { queue: [...before, playing, ...added, ...after], index: before.length };
}

/** `queue` without the song at `at`; the playing song cannot be taken out. */
export function removedAt<T>(queue: readonly T[], index: number, at: number): Placed<T> {
	if (at === index || queue[at] === undefined) {
		return { queue, index };
	}
	return { queue: queue.filter((_, i) => i !== at), index: at < index ? index - 1 : index };
}

/** `queue` with the song at `from` moved to `to`; the playing song goes on playing. */
export function moved<T>(queue: readonly T[], index: number, from: number, to: number): Placed<T> {
	if (queue[from] === undefined || queue[to] === undefined || from === to) {
		return { queue, index };
	}
	// Positions are moved rather than songs, so the playing one is found again by its old place.
	const order = queue.map((_, i) => i).filter((i) => i !== from);
	order.splice(to, 0, from);
	return { queue: order.map((i) => queue[i] as T), index: order.indexOf(index) };
}

/** `queue` with nothing waiting after the playing song. */
export function withoutUpcoming<T>(queue: readonly T[], index: number): Placed<T> {
	return { queue: queue.slice(0, index + 1), index };
}

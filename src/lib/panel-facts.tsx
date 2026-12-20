import { Clock, Disc3, ListMusic } from "lucide-react";
import type { Fact } from "#/components/panel-header.tsx";
import type { Track } from "#/lib/api.ts";
import { duration } from "#/lib/format.ts";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** How many songs, and how long they play together. */
export function songFacts(tracks: readonly Track[]): Fact[] {
	const seconds = tracks.reduce((n, t) => n + (t.durationMs ?? 0), 0) / 1000;
	const count = plural(tracks.length, "song", "songs");
	const facts: Fact[] = [
		{
			icon: <ListMusic />,
			label: String(tracks.length),
			title: count,
			words: count,
		},
	];
	if (seconds >= 1) {
		const length = duration(seconds);
		facts.push({ icon: <Clock />, label: length, title: "Total length", words: length });
	}
	return facts;
}

export function albumFact(count: number): Fact {
	const words = plural(count, "album", "albums");
	return { icon: <Disc3 />, label: String(count), title: words, words };
}

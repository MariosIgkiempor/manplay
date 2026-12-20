/** A song's place in a playlist or the queue, counted from 1, in a column the titles line up after. */
export function PlaceNumber({ index }: { index: number }) {
	return (
		<span className="w-6 shrink-0 font-mono text-2xs text-muted-foreground tabular-nums tracking-figure">
			{index + 1}
		</span>
	);
}

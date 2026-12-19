import { camelot } from "#/lib/musical-key.ts";

/**
 * The colour of a record's label, which says what a page or a state is about. A small set on
 * purpose: a label is a signal, not decoration.
 * - `cut`: the library, and anything ordinary (the accent).
 * - `ok`: healthy, safe, done.
 * - `warn`: waiting for the person.
 * - `bad`: failed.
 * - `gear`: DJ gear, a USB drive.
 * - `plain`: settings and other quiet pages.
 * - `blank`: a white label, for what is still empty.
 */
export type RecordTone = "cut" | "ok" | "warn" | "bad" | "gear" | "plain" | "blank";

/** A record's label: a tone, or the cover of a song. */
export type RecordLabel = RecordTone | { cover: number };

export const TONE_COLOR: Record<RecordTone, string> = {
	cut: "var(--primary)",
	ok: "var(--success)",
	warn: "var(--warning)",
	bad: "var(--destructive)",
	gear: "var(--move)",
	plain: "var(--muted-foreground)",
	blank: "oklch(0.97 0.005 85)",
};

/**
 * How figures are set (BPM, counts, sizes, times): the mono face, a touch smaller than the text
 * round it since it is condensed, with digits that line up.
 */
export const FIGURE = "font-mono tabular-nums text-[0.92em]";

/** Songs in an order and groups on a page are numbered like a record's sides: A1 to A4, B1... */
export function sideNumber(index: number): string {
	const side = String.fromCharCode(65 + (Math.floor(index / 4) % 26));
	return `${side}${(index % 4) + 1}`;
}

/**
 * Where a key sits on the Camelot wheel, as a hue: 30° per number, and the B (major) keys 12°
 * further round than the A keys, so 8A and 8B are neighbours but not the same colour. Null for a
 * key that is not on the wheel.
 */
export function keyHue(musicalKey: string): number | null {
	const code = /^(1[0-2]|[1-9])([AB])$/.exec(camelot(musicalKey) ?? musicalKey);
	if (!code) {
		return null;
	}
	return (Number(code[1]) - 1) * 30 + (code[2] === "B" ? 12 : 0);
}

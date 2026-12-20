/**
 * Compares two strings for sorting, ignoring case and accents (`é` sorts with `e`). One collator
 * is made once and shared: `localeCompare` with options builds a new one on every call, which
 * made sorting a large library take a noticeable moment.
 */
export const compareText: (a: string, b: string) => number = new Intl.Collator(undefined, {
	sensitivity: "base",
}).compare;

/**
 * A text as every search compares it: without case or accents, so `solene` finds `Mira Solène`. Only
 * for finding; whether two names are the same still goes by their accents.
 */
export const foldText = (text: string): string =>
	text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Where `query` is found in `text`, as a search finds it, or null: to mark it there. */
export function findText(text: string, query: string): { start: number; end: number } | null {
	const wanted = foldText(query.trim());
	if (wanted === "") {
		return null;
	}
	// Folding can shorten or lengthen a character, so each folded one remembers where it came from.
	let folded = "";
	const origins: number[] = [];
	let at = 0;
	for (const character of text) {
		const piece = foldText(character);
		folded += piece;
		origins.push(...Array.from(piece, () => at));
		at += character.length;
	}
	const found = folded.indexOf(wanted);
	return found === -1
		? null
		: { start: origins[found] ?? 0, end: origins[found + wanted.length] ?? at };
}

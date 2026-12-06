/**
 * Two versions of a short text (a title, a genre) compared piece by piece: words and the spaces
 * between them. What both start and end with stays; the middle is what was taken out and what
 * was put in.
 */
export interface TextDiff {
	/** What both versions start with. */
	before: string;
	/** What the old version had in the middle. */
	removed: string;
	/** What the new version has in the middle. */
	added: string;
	/** What both versions end with. */
	after: string;
}

const PIECES = /(\s+)/;

export function diffText(from: string, to: string): TextDiff {
	const a = from.split(PIECES).filter(Boolean);
	const b = to.split(PIECES).filter(Boolean);
	let head = 0;
	while (head < a.length && head < b.length && a[head] === b[head]) {
		head++;
	}
	let tail = 0;
	while (
		tail < a.length - head &&
		tail < b.length - head &&
		a[a.length - 1 - tail] === b[b.length - 1 - tail]
	) {
		tail++;
	}
	return {
		before: a.slice(0, head).join(""),
		removed: a.slice(head, a.length - tail).join(""),
		added: b.slice(head, b.length - tail).join(""),
		after: a.slice(a.length - tail).join(""),
	};
}

/**
 * The text that was taken out or put in, without the spaces at its ends, which stay outside the
 * mark so it hugs the words: `[lead, marked, trail]`.
 */
export function trimmed(text: string): [lead: string, marked: string, trail: string] {
	const marked = text.trim();
	if (marked === "") {
		return [text, "", ""];
	}
	const lead = text.slice(0, text.indexOf(marked));
	return [lead, marked, text.slice(lead.length + marked.length)];
}

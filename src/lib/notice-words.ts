import type { ReactNode } from "react";

/** The words of a notice made of text alone, and the number in them; null for any other. */
export function wordsAndNumber(children: ReactNode): { words: string; number: string } | null {
	const parts = [children].flat();
	if (!parts.every((part) => typeof part === "string" || typeof part === "number")) {
		return null;
	}
	const words = parts.join("");
	const number = words.match(/\d+(?:[^\w]\d+)*/)?.[0];
	return number === undefined ? null : { words, number };
}

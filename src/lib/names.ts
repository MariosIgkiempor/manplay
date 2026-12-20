/** Separator between several names in one tag, as the backend writes it (`A; B`). */
export const NAME_SEPARATOR = "; ";

/** Names in a list tag: split on `;`, trimmed, empties dropped. */
export function splitNames(value: string): string[] {
	return value
		.split(";")
		.map((n) => n.trim())
		.filter((n) => n !== "");
}

/** The names of a list tag as people read them (`A, B`). A field to edit keeps the tag's own form. */
export const listNames = (value: string): string => splitNames(value).join(", ");

export function joinNames(names: readonly string[]): string {
	return names.join(NAME_SEPARATOR);
}

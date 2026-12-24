/**
 * Whether two values are the same, or are objects with the same entries, each compared with `same`:
 * by identity unless told otherwise.
 */
export function shallowEqual(
	a: unknown,
	b: unknown,
	same: (x: unknown, y: unknown) => boolean = Object.is,
): boolean {
	if (Object.is(a, b)) {
		return true;
	}
	if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
		return false;
	}
	const before = new Map(Object.entries(a));
	const after = Object.entries(b);
	return (
		before.size === after.length &&
		after.every(([name, value]) => before.has(name) && same(before.get(name), value))
	);
}

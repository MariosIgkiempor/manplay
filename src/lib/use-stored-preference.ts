import { type SetStateAction, useCallback, useState } from "react";
import type { z } from "zod";

function loadFlag(key: string, fallback: boolean): boolean {
	try {
		const stored = localStorage.getItem(key);
		return stored === null ? fallback : stored === "1";
	} catch {
		return fallback;
	}
}

/**
 * An on/off preference remembered in this browser between launches (a per-device choice, so it
 * is not stored with the library).
 */
export function useStoredFlag(
	key: string,
	initial: boolean,
): [boolean, (on: SetStateAction<boolean>) => void] {
	const [on, setOn] = useState(() => loadFlag(key, initial));
	const set = useCallback(
		(change: SetStateAction<boolean>) => {
			setOn((was) => {
				const next = typeof change === "function" ? change(was) : change;
				try {
					localStorage.setItem(key, next ? "1" : "0");
				} catch {
					// Not remembered; the choice still applies now.
				}
				return next;
			});
		},
		[key],
	);
	return [on, set];
}

function loadNumber(key: string, fallback: number): number {
	try {
		const stored = localStorage.getItem(key);
		const n = stored === null ? Number.NaN : Number(stored);
		return Number.isFinite(n) ? n : fallback;
	} catch {
		return fallback;
	}
}

/** A number remembered in this browser between launches, like {@link useStoredFlag}. */
export function useStoredNumber(
	key: string,
	initial: number,
): [number, (n: SetStateAction<number>) => void] {
	const [value, setValue] = useState(() => loadNumber(key, initial));
	const set = useCallback(
		(change: SetStateAction<number>) => {
			setValue((was) => {
				const next = typeof change === "function" ? change(was) : change;
				try {
					localStorage.setItem(key, String(next));
				} catch {
					// Not remembered; the value still applies now.
				}
				return next;
			});
		},
		[key],
	);
	return [value, set];
}

/**
 * A value remembered in this browser as JSON, read back through `schema`: a value it refuses, one
 * that is not JSON, or none at all is `fallback`.
 */
export function loadStoredValue<T>(key: string, schema: z.ZodType<T>, fallback: T): T {
	try {
		const stored = localStorage.getItem(key);
		if (stored === null) {
			return fallback;
		}
		const parsed = schema.safeParse(JSON.parse(stored));
		return parsed.success ? parsed.data : fallback;
	} catch {
		return fallback;
	}
}

/** A value remembered in this browser between launches, checked by `schema` when read back. */
export function useStoredValue<T>(
	key: string,
	schema: z.ZodType<T>,
	initial: T,
): [T, (next: T) => void] {
	const [value, setValue] = useState(() => loadStoredValue(key, schema, initial));
	const set = useCallback(
		(next: T) => {
			setValue(next);
			try {
				localStorage.setItem(key, JSON.stringify(next));
			} catch {
				// Not remembered; the value still applies now.
			}
		},
		[key],
	);
	return [value, set];
}

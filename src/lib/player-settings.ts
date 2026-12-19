import { z } from "zod";
import { REPEATS, type Repeat } from "#/lib/audio-engine.ts";

/** How the player was left on this device, remembered for the next launch. */
export interface PlayerSettings {
	volume: number;
	muted: boolean;
	shuffle: boolean;
	repeat: Repeat;
}

export const DEFAULT_PLAYER_SETTINGS: PlayerSettings = {
	volume: 0.9,
	muted: false,
	shuffle: false,
	repeat: "off",
};

/** Each setting's localStorage key (the old name, so nothing stored is lost) and what it holds. */
const STORED = {
	volume: { key: "manplay.player.volume", schema: z.number().min(0).max(1) },
	muted: { key: "manplay.player.muted", schema: z.boolean() },
	shuffle: { key: "manplay.player.shuffle", schema: z.boolean() },
	repeat: { key: "manplay.player.repeat", schema: z.enum(REPEATS) },
} as const satisfies { [K in keyof PlayerSettings]: { key: string; schema: z.ZodType } };

/** This device's localStorage, or null where the page may not use it. */
export function storage(): Storage | null {
	try {
		return typeof localStorage === "undefined" ? null : localStorage;
	} catch {
		return null;
	}
}

function readOne<K extends keyof PlayerSettings>(
	from: Pick<Storage, "getItem"> | null,
	name: K,
): PlayerSettings[K] {
	try {
		const raw = from?.getItem(STORED[name].key);
		const parsed = STORED[name].schema.safeParse(raw == null ? undefined : JSON.parse(raw));
		return parsed.success ? (parsed.data as PlayerSettings[K]) : DEFAULT_PLAYER_SETTINGS[name];
	} catch {
		return DEFAULT_PLAYER_SETTINGS[name];
	}
}

/** The settings as stored; anything missing or unreadable is its default. */
export function readPlayerSettings(
	from: Pick<Storage, "getItem"> | null = storage(),
): PlayerSettings {
	return {
		volume: readOne(from, "volume"),
		muted: readOne(from, "muted"),
		shuffle: readOne(from, "shuffle"),
		repeat: readOne(from, "repeat"),
	};
}

/** Remembers one setting; not remembered when storage refuses, and the player works on. */
export function savePlayerSetting<K extends keyof PlayerSettings>(
	name: K,
	value: PlayerSettings[K],
	to: Pick<Storage, "setItem"> | null = storage(),
): void {
	try {
		to?.setItem(STORED[name].key, JSON.stringify(value));
	} catch {
		// Not remembered.
	}
}

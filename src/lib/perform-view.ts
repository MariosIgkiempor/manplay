import { z } from "zod";
import type { Track } from "#/lib/api.ts";
import { camelot } from "#/lib/musical-key.ts";
import { useStoredValue } from "#/lib/use-stored-preference.ts";
import type { DetailLook } from "#/lib/waveform-draw.ts";

/** How much of the decks' and mixer's on-screen controls show: all, the essentials, or none. */
export const CONTROL_AMOUNTS = ["full", "slim", "none"] as const;
/**
 * What each deck shows of its song: a scrolling waveform in the deck, both waveforms across the
 * top, deck 1 over 2, or no waveform but a record turning on a turntable.
 */
export const DECK_LAYOUTS = ["beside", "stacked", "turntable"] as const;
/** What the scrolling waveform is painted in. */
export const WAVE_COLOURS = ["theme", "blue", "spectrum", "mono"] as const;
/** How a column of it is drawn: about the middle, or up from the foot. */
export const WAVE_SHAPES = ["mirrored", "bottom"] as const;
/** Where the playhead stands across the scrolling view. */
export const PLAYHEADS = ["centre", "third"] as const;
/** The beat grid over the waveform: lines down it and ticks at its edges, the ticks alone, or none. */
export const BEAT_GRIDS = ["lines", "ticks", "off"] as const;
/** Seconds of the song either side of the centre of the scrolling view. */
export const ZOOMS = ["2", "4", "8"] as const;
export const ROW_DENSITIES = ["compact", "normal", "roomy"] as const;
/** How songs that suit the one the room hears are shown: not at all, marked, or the rest dimmed. */
export const MATCH_SHOWS = ["off", "mark", "dim"] as const;
/** The columns a song list can add to its own. */
export const SONG_COLUMNS = ["cover", "genre", "year", "tags"] as const;
export type SongColumn = (typeof SONG_COLUMNS)[number];

export const DEFAULT_VIEW = {
	controls: "full",
	/** Each control's key on the keyboard, written on it. */
	shortcuts: true,
	layout: "beside",
	waveColour: "theme",
	waveShape: "mirrored",
	playhead: "centre",
	beatGrid: "lines",
	zoom: "4",
	rowDensity: "normal",
	match: "off",
	columns: { cover: false, genre: false, year: false, tags: false },
} as const;

const shown = z.boolean().catch(false);

/**
 * Perform's look as kept in this browser. Each setting falls back to its default on its own, so
 * a value kept by another build (a setting it lacked, a choice it did not have) costs only that
 * setting.
 */
export const performViewSchema = z
	.object({
		controls: z.enum(CONTROL_AMOUNTS).catch(DEFAULT_VIEW.controls),
		shortcuts: z.boolean().catch(DEFAULT_VIEW.shortcuts),
		layout: z.enum(DECK_LAYOUTS).catch(DEFAULT_VIEW.layout),
		waveColour: z.enum(WAVE_COLOURS).catch(DEFAULT_VIEW.waveColour),
		waveShape: z.enum(WAVE_SHAPES).catch(DEFAULT_VIEW.waveShape),
		playhead: z.enum(PLAYHEADS).catch(DEFAULT_VIEW.playhead),
		beatGrid: z.enum(BEAT_GRIDS).catch(DEFAULT_VIEW.beatGrid),
		zoom: z.enum(ZOOMS).catch(DEFAULT_VIEW.zoom),
		rowDensity: z.enum(ROW_DENSITIES).catch(DEFAULT_VIEW.rowDensity),
		match: z.enum(MATCH_SHOWS).catch(DEFAULT_VIEW.match),
		columns: z
			.object({ cover: shown, genre: shown, year: shown, tags: shown })
			.catch(DEFAULT_VIEW.columns),
	})
	.catch(DEFAULT_VIEW);

export type PerformView = z.infer<typeof performViewSchema>;

export const VIEW_KEY = "manplay.perform.view";

/** Perform's look on this computer, remembered between launches. */
export function usePerformView(): [PerformView, (next: PerformView) => void] {
	return useStoredValue(VIEW_KEY, performViewSchema, DEFAULT_VIEW);
}

/** Whether `view` is as the app starts with. */
export function isDefaultView(view: PerformView): boolean {
	return JSON.stringify(performViewSchema.parse(view)) === JSON.stringify(DEFAULT_VIEW);
}

type Pixels = number;

/** A song row's height at each density. */
export const ROW_HEIGHT: Record<PerformView["rowDensity"], Pixels> = {
	compact: 24,
	normal: 32,
	roomy: 44,
};

/** The playhead's place across the scrolling view, 0 to 1. */
const PLAYHEAD_AT: Record<PerformView["playhead"], number> = { centre: 0.5, third: 1 / 3 };

/** How the scrolling waveform is drawn under `view`. */
export function detailLook(view: PerformView): DetailLook {
	return {
		colour: view.waveColour,
		shape: view.waveShape,
		playheadAt: PLAYHEAD_AT[view.playhead],
		grid: view.beatGrid,
	};
}

/** Seconds either side of the centre of the scrolling view. */
export function zoomSeconds(view: PerformView): number {
	return Number(view.zoom);
}

/** How a song suits the one playing out: its key and its tempo, each fitting or not. */
export interface Match {
	key: boolean;
	tempo: boolean;
}

/**
 * How far apart two tempos may be, as a share, and still mix: inside the ±8% a deck's tempo
 * slider reaches, with room left to ride it.
 */
const TEMPO_REACH = 0.06;

/** Neighbours on the Camelot wheel: the same key, one step round, or the relative key. */
function keysFit(a: string, b: string): boolean {
	const one = camelot(a);
	const other = camelot(b);
	if (one === null || other === null) {
		return false;
	}
	const apart = Math.abs(Number.parseInt(one, 10) - Number.parseInt(other, 10));
	const steps = Math.min(apart, 12 - apart);
	return one.slice(-1) === other.slice(-1) ? steps <= 1 : steps === 0;
}

/** Whether `bpm` mixes with `playing`: at its own tempo, at half or at double. */
function temposFit(bpm: number, playing: number): boolean {
	return [bpm, bpm * 2, bpm / 2].some((tempo) => Math.abs(tempo / playing - 1) <= TEMPO_REACH);
}

/** How `song` suits `playing`; null when there is nothing to compare it with. */
export function matchOf(
	song: Pick<Track, "id" | "key" | "bpm">,
	playing: Pick<Track, "id" | "key" | "bpm"> | null,
): Match | null {
	if (playing === null || song.id === playing.id) {
		return null;
	}
	return {
		key: song.key !== null && playing.key !== null && keysFit(song.key, playing.key),
		tempo: song.bpm !== null && playing.bpm !== null && temposFit(song.bpm, playing.bpm),
	};
}

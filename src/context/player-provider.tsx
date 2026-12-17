import {
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useState,
	useSyncExternalStore,
} from "react";
import {
	type PlayerApi,
	PlayerContext,
	PlayerTimeContext,
	usePlayer,
} from "#/context/player-context.ts";
import type { Track } from "#/lib/api.ts";
import type { AudioEngine } from "#/lib/audio-engine.ts";
import { NativeAudioEngine } from "#/lib/native-audio-engine.ts";
import { useDevice } from "#/lib/queries.ts";
import { withAdded, withNext } from "#/lib/queue.ts";
import { useMediaSession } from "#/lib/use-media-session.ts";
import { WebAudioEngine } from "#/lib/web-audio-engine.ts";

const INITIAL_VOLUME = 0.9;

function EngineProvider({ engine, children }: { engine: AudioEngine; children: ReactNode }) {
	const state = useSyncExternalStore(engine.subscribe, engine.getState, engine.getState);
	const time = useSyncExternalStore(
		engine.subscribe,
		engine.getReportedTime,
		engine.getReportedTime,
	);
	const [volume, setVolumeState] = useState(INITIAL_VOLUME);
	const current = state.queue[state.index] ?? null;

	const setVolume = useCallback(
		(next: number) => {
			engine.setVolume(next);
			setVolumeState(next);
		},
		[engine],
	);

	/** Puts songs into the queue with `place`; with nothing loaded, plays them. */
	const queueSongs = useCallback(
		(songs: readonly Track[], place: typeof withNext) => {
			const { queue, index } = engine.getState();
			if (queue[index] === undefined) {
				engine.play(songs, 0);
			} else {
				engine.setQueue(place(queue, index, songs), index);
			}
		},
		[engine],
	);

	const controls = useMemo(
		() => ({
			play: (queue: readonly Track[], index: number) => engine.play(queue, index),
			load: (queue: readonly Track[], index: number) => engine.load(queue, index),
			playNext: (songs: readonly Track[]) => queueSongs(songs, withNext),
			addToQueue: (songs: readonly Track[]) => queueSongs(songs, withAdded),
			toggle: () => (engine.getState().playing ? engine.pause() : engine.resume()),
			next: () => engine.next(),
			prev: () => engine.previous(),
			seek: (seconds: number) => engine.seek(seconds),
			getTime: () => engine.getTime(),
			setStartPoint: (pick: Parameters<AudioEngine["setStartPoint"]>[0]) =>
				engine.setStartPoint(pick),
		}),
		[engine, queueSongs],
	);

	const value = useMemo<PlayerApi>(
		() => ({ ...state, ...controls, current, volume, setVolume }),
		[state, controls, current, volume, setVolume],
	);

	return (
		<PlayerContext.Provider value={value}>
			<PlayerTimeContext.Provider value={time}>{children}</PlayerTimeContext.Provider>
		</PlayerContext.Provider>
	);
}

/**
 * The media keys and the system's Now Playing controls work the page's own player; the system's
 * player answers them itself.
 */
function MediaKeys() {
	useMediaSession(usePlayer());
	return null;
}

/** Plays songs, with the engine this device has. */
export function PlayerProvider({ children }: { children: ReactNode }) {
	const { player } = useDevice();
	const [engine, setEngine] = useState<AudioEngine | null>(null);
	useEffect(() => {
		const made = player === "native" ? new NativeAudioEngine() : new WebAudioEngine(INITIAL_VOLUME);
		setEngine(made);
		return () => made.dispose();
	}, [player]);
	if (engine === null) {
		return null;
	}
	return (
		<EngineProvider engine={engine}>
			{player === "page" && <MediaKeys />}
			{children}
		</EngineProvider>
	);
}

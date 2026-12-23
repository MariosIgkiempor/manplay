import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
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
import { type AudioEngine, nextIndex, type Repeat } from "#/lib/audio-engine.ts";
import { NativeAudioEngine } from "#/lib/native-audio-engine.ts";
import {
	type Restored,
	restored,
	type Session,
	type SessionKeeper,
	sessionOf,
} from "#/lib/player-session.ts";
import {
	type PlayerSettings,
	readPlayerSettings,
	savePlayerSetting,
} from "#/lib/player-settings.ts";
import { tracksQuery, useDevice } from "#/lib/queries.ts";
import {
	moved,
	type Placed,
	removedAt,
	shuffled,
	unshuffled,
	withAdded,
	withNext,
	withoutUpcoming,
} from "#/lib/queue.ts";
import { crossingNow, onCrossingChange } from "#/lib/tutorial-transition.ts";
import { useMediaSession } from "#/lib/use-media-session.ts";
import { WebAudioEngine } from "#/lib/web-audio-engine.ts";

/**
 * Puts back the queue the player was left with on this device, paused where it was. The songs
 * come from the library as the query cache has it; when the library cannot be listed, nothing is
 * put back and nothing is said. Settles with what was put back, or null.
 */
async function restoreQueue(
	engine: AudioEngine,
	session: Session,
	queryClient: QueryClient,
	signal: AbortSignal,
): Promise<Restored | null> {
	const stored = await session.read();
	if (stored === null || signal.aborted) {
		return null;
	}
	const tracks = await queryClient.fetchQuery(tracksQuery).catch(() => null);
	if (tracks === null || signal.aborted) {
		return null;
	}
	const back = restored(
		stored.queue,
		stored.position,
		new Map(tracks.map((track) => [track.id, track])),
	);
	if (back === null) {
		return null;
	}
	return (await engine.restore(back.queue, back.index, back.at)) ? back : null;
}

function EngineProvider({
	engine,
	session,
	settings,
	restoring,
	children,
}: {
	engine: AudioEngine;
	/** Where this device keeps the player between launches. */
	session: Session;
	/** How the player was left, read once when the engine was made. */
	settings: PlayerSettings;
	/** The queue as it was left being put back; settles with what was, or null. */
	restoring: Promise<Restored | null>;
	children: ReactNode;
}) {
	const state = useSyncExternalStore(engine.subscribe, engine.getState, engine.getState);
	const time = useSyncExternalStore(
		engine.subscribe,
		engine.getReportedTime,
		engine.getReportedTime,
	);
	const [volume, setVolumeState] = useState(settings.volume);
	const [muted, setMuted] = useState(settings.muted);
	const [shuffle, setShuffleState] = useState(settings.shuffle);
	/** The queue as it was before shuffle mixed it, to put it back; null when not shuffled. */
	const source = useRef<readonly Track[] | null>(null);
	const current = state.queue[state.index] ?? null;

	// What is stored is kept until the queue has been put back from it, so the empty player at
	// launch cannot wipe it first; then the player is stored as it stands, and on every change.
	useEffect(() => {
		let saver: SessionKeeper | null = null;
		let live = true;
		const save = () => saver?.saw(engine.getState(), engine.getReportedTime(), source.current);
		const leave = () => saver?.leaving(engine.getState(), engine.getReportedTime());
		const unsubscribe = engine.subscribe(save);
		window.addEventListener("pagehide", leave);
		void restoring.then((back) => {
			if (!live) {
				return;
			}
			if (back !== null) {
				source.current = back.source;
			}
			saver = session.keeper();
			save();
		});
		return () => {
			live = false;
			unsubscribe();
			window.removeEventListener("pagehide", leave);
		};
	}, [engine, session, restoring]);

	const setVolume = useCallback(
		(next: number) => {
			engine.setVolume(next);
			setVolumeState(next);
			setMuted(false);
			savePlayerSetting("volume", next);
			savePlayerSetting("muted", false);
		},
		[engine],
	);

	const toggleMute = useCallback(() => {
		const next = !muted;
		engine.setVolume(next ? 0 : volume);
		setMuted(next);
		savePlayerSetting("muted", next);
	}, [engine, muted, volume]);

	const play = useCallback(
		(queue: readonly Track[], index: number) => {
			source.current = shuffle ? queue : null;
			const shown = shuffle ? shuffled(queue, index, Math.random) : { queue, index };
			engine.play(shown.queue, shown.index);
		},
		[engine, shuffle],
	);

	const setShuffle = useCallback(
		(on: boolean) => {
			setShuffleState(on);
			savePlayerSetting("shuffle", on);
			const { queue, index } = engine.getState();
			if (queue[index] === undefined) {
				source.current = null;
				return;
			}
			if (on) {
				source.current = queue;
				const mixed = shuffled(queue, index, Math.random);
				engine.setQueue(mixed.queue, mixed.index);
			} else if (source.current !== null) {
				const back = unshuffled(queue, index, source.current);
				source.current = null;
				engine.setQueue(back.queue, back.index);
			}
		},
		[engine],
	);

	/** Changes the queue around the playing song with `edit`. */
	const edit = useCallback(
		(change: (queue: readonly Track[], index: number) => Placed<Track>) => {
			const { queue, index } = engine.getState();
			if (queue[index] !== undefined) {
				const next = change(queue, index);
				engine.setQueue(next.queue, next.index);
			}
		},
		[engine],
	);

	/** Puts songs into the queue with `place`; with nothing loaded, plays them. */
	const queueSongs = useCallback(
		(songs: readonly Track[], place: typeof withNext) => {
			const { queue, index } = engine.getState();
			if (queue[index] === undefined) {
				play(songs, 0);
			} else {
				engine.setQueue(place(queue, index, songs), index);
			}
		},
		[engine, play],
	);

	const controls = useMemo(
		() => ({
			play,
			setShuffle,
			load: (queue: readonly Track[], index: number) => engine.load(queue, index),
			jumpTo: (index: number) => engine.play(engine.getState().queue, index),
			playNext: (songs: readonly Track[]) => queueSongs(songs, withNext),
			addToQueue: (songs: readonly Track[]) => queueSongs(songs, withAdded),
			removeFromQueue: (at: number) => edit((queue, index) => removedAt(queue, index, at)),
			moveInQueue: (from: number, to: number) =>
				edit((queue, index) => moved(queue, index, from, to)),
			clearUpcoming: () => edit(withoutUpcoming),
			setRepeat: (repeat: Repeat) => {
				engine.setRepeat(repeat);
				savePlayerSetting("repeat", repeat);
			},
			toggle: () => (engine.getState().playing ? engine.pause() : engine.resume()),
			next: () => engine.next(),
			prev: () => engine.previous(),
			seek: (seconds: number) => engine.seek(seconds),
			hold: () => engine.hold(),
			letGo: () => engine.letGo(),
			getTime: () => engine.getTime(),
			getSpeed: () => engine.getSpeed(),
			setStartPoint: (pick: Parameters<AudioEngine["setStartPoint"]>[0]) =>
				engine.setStartPoint(pick),
		}),
		[engine, play, setShuffle, queueSongs, edit],
	);

	const value = useMemo<PlayerApi>(
		() => ({
			...state,
			...controls,
			current,
			hasNext: nextIndex(state.queue.length, state.index, state.repeat, "pressed") !== null,
			volume,
			setVolume,
			muted,
			toggleMute,
			shuffle,
		}),
		[state, controls, current, volume, setVolume, muted, toggleMute, shuffle],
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

/** Plays songs, with the engine this device has, set as the player was left on this device. */
export function PlayerProvider({ children }: { children: ReactNode }) {
	const { player } = useDevice();
	const queryClient = useQueryClient();
	const [made, setMade] = useState<{
		engine: AudioEngine;
		session: Session;
		settings: PlayerSettings;
		restoring: Promise<Restored | null>;
	} | null>(null);
	useEffect(() => {
		const settings = readPlayerSettings();
		const engine =
			player === "native"
				? new NativeAudioEngine()
				: new WebAudioEngine(settings.muted ? 0 : settings.volume);
		engine.setRepeat(settings.repeat);
		const session = sessionOf(player);
		const stop = new AbortController();
		const restoring = restoreQueue(engine, session, queryClient, stop.signal).catch(() => null);
		setMade({ engine, session, settings, restoring });
		// A phone's system player outlives the page, and the tutorial's app could not stop it.
		const stopWatching = onCrossingChange(() => {
			if (crossingNow().phase === "covering") {
				engine.pause();
			}
		});
		return () => {
			stop.abort();
			stopWatching();
			engine.dispose();
		};
	}, [player, queryClient]);
	if (made === null) {
		return null;
	}
	return (
		<EngineProvider {...made}>
			{player === "page" && <MediaKeys />}
			{children}
		</EngineProvider>
	);
}

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	type PlayerApi,
	PlayerContext,
	PlayerTimeContext,
	type StartPoint,
} from "#/context/player-context.ts";
import { streamPrefetch, type Track, trackUrl } from "#/lib/api.ts";
import { withAdded, withNext } from "#/lib/queue.ts";
import { useMediaSession } from "#/lib/use-media-session.ts";

const RESTART_THRESHOLD_SECONDS = 3;

function describeError(e: unknown): string | null {
	// Starting a new track aborts the previous play() promise; that is not an error.
	if (e instanceof DOMException && e.name === "AbortError") {
		return null;
	}
	return e instanceof Error ? e.message : String(e);
}

export function PlayerProvider({ children }: { children: ReactNode }) {
	const audioRef = useRef<HTMLAudioElement>(null);
	const [queue, setQueue] = useState<readonly Track[]>([]);
	const [index, setIndex] = useState(0);
	const [playing, setPlaying] = useState(false);
	const [time, setTime] = useState(0);
	const [duration, setDuration] = useState(0);
	const [volume, setVolumeState] = useState(0.9);
	const [error, setError] = useState<string | null>(null);

	const current = queue[index] ?? null;
	const currentPath = current?.path ?? null;
	const currentId = current?.id ?? null;
	const currentFileState = current?.fileState ?? null;
	// Whether the next song loaded starts playing; `load` turns it off for one song.
	const autoplay = useRef(true);
	const startPoint = useRef<StartPoint | null>(null);
	const setStartPoint = useCallback((pick: StartPoint | null) => {
		startPoint.current = pick;
	}, []);

	const start = useCallback(() => {
		audioRef.current?.play().catch((e: unknown) => setError(describeError(e)));
	}, []);

	useEffect(() => {
		const audio = audioRef.current;
		if (audio === null || currentPath === null || currentId === null || currentFileState === null) {
			return;
		}
		setError(null);
		let stale = false;
		trackUrl({ id: currentId, path: currentPath, fileState: currentFileState })
			.then((src) => {
				if (!stale) {
					audio.src = src;
					if (autoplay.current) {
						start();
					}
					autoplay.current = true;
				}
			})
			.catch((e: unknown) => {
				if (!stale) {
					setError(describeError(e));
				}
			});
		return () => {
			stale = true;
		};
	}, [currentId, currentPath, currentFileState, start]);

	useEffect(() => {
		if (audioRef.current) {
			audioRef.current.volume = volume;
		}
	}, [volume]);

	// The next song, when it is streamed, comes down while this one plays, so it starts at once.
	const following = queue[index + 1];
	const nextStreamedId = following?.fileState === "streamed" ? following.id : null;
	useEffect(() => {
		if (nextStreamedId !== null) {
			streamPrefetch(nextStreamedId).catch(() => {});
		}
	}, [nextStreamedId]);

	const play = useCallback(
		(nextQueue: readonly Track[], startIndex: number) => {
			const target = nextQueue[startIndex];
			if (target === undefined) {
				return;
			}
			autoplay.current = true;
			setQueue(nextQueue);
			setIndex(startIndex);
			// Same file again: the src effect will not fire, so restart it by hand.
			if (audioRef.current && target.path === currentPath) {
				audioRef.current.currentTime = 0;
				start();
			}
		},
		[currentPath, start],
	);

	const load = useCallback(
		(nextQueue: readonly Track[], startIndex: number) => {
			const target = nextQueue[startIndex];
			if (target === undefined || target.path === currentPath) {
				return;
			}
			autoplay.current = false;
			setQueue(nextQueue);
			setIndex(startIndex);
		},
		[currentPath],
	);

	const playNext = useCallback(
		(songs: readonly Track[]) => {
			if (current === null) {
				play(songs, 0);
			} else {
				setQueue((q) => withNext(q, index, songs));
			}
		},
		[current, index, play],
	);

	const addToQueue = useCallback(
		(songs: readonly Track[]) => {
			if (current === null) {
				play(songs, 0);
			} else {
				setQueue((q) => withAdded(q, index, songs));
			}
		},
		[current, index, play],
	);

	const toggle = useCallback(() => {
		const audio = audioRef.current;
		if (audio === null || currentPath === null) {
			return;
		}
		if (audio.paused) {
			start();
		} else {
			audio.pause();
		}
	}, [currentPath, start]);

	const next = useCallback(() => {
		setIndex((i) => (i + 1 < queue.length ? i + 1 : i));
	}, [queue.length]);

	const prev = useCallback(() => {
		const audio = audioRef.current;
		if (audio && audio.currentTime > RESTART_THRESHOLD_SECONDS) {
			audio.currentTime = 0;
			return;
		}
		setIndex((i) => Math.max(0, i - 1));
	}, []);

	const seek = useCallback((seconds: number) => {
		if (audioRef.current) {
			audioRef.current.currentTime = seconds;
		}
	}, []);

	const getTime = useCallback(() => audioRef.current?.currentTime ?? 0, []);

	const onEnded = useCallback(() => {
		if (index + 1 < queue.length) {
			setIndex(index + 1);
		} else {
			// The queue has run out: nothing is loaded any more, so the player bar can go.
			setPlaying(false);
			setQueue([]);
			setIndex(0);
		}
	}, [index, queue.length]);

	const value = useMemo<PlayerApi>(
		() => ({
			current,
			queue,
			index,
			playing,
			duration,
			volume,
			error,
			play,
			load,
			playNext,
			addToQueue,
			toggle,
			next,
			prev,
			seek,
			getTime,
			setVolume: setVolumeState,
			setStartPoint,
		}),
		[
			current,
			queue,
			index,
			playing,
			duration,
			volume,
			error,
			play,
			load,
			playNext,
			addToQueue,
			toggle,
			next,
			prev,
			seek,
			getTime,
			setStartPoint,
		],
	);

	useMediaSession(value);

	return (
		<PlayerContext.Provider value={value}>
			<PlayerTimeContext.Provider value={time}>{children}</PlayerTimeContext.Provider>
			{/* biome-ignore lint/a11y/useMediaCaption: music playback has no captions */}
			<audio
				ref={audioRef}
				onPlay={() => setPlaying(true)}
				onPause={() => setPlaying(false)}
				// A new source stops the old one without a pause event; a song loaded to edit stays still.
				onEmptied={() => setPlaying(false)}
				onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
				onLoadedMetadata={(e) => {
					const audio = e.currentTarget;
					setDuration(audio.duration);
					const pick = startPoint.current;
					if (current === null || pick === null) {
						return;
					}
					const src = audio.src;
					void Promise.resolve(pick(current, audio.duration))
						.then((at) => {
							if (at !== null && at > 0 && at < audio.duration && audio.src === src) {
								audio.currentTime = at;
							}
						})
						.catch(() => {});
				}}
				onEnded={onEnded}
				onError={() =>
					setError(
						currentFileState === "streamed"
							? "Could not stream this song: the destination may be out of reach"
							: "Could not play this file",
					)
				}
			/>
		</PlayerContext.Provider>
	);
}

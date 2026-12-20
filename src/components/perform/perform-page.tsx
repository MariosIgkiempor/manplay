import { Cable, Headphones, Speaker } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ErrorState, Page } from "#/components/page.tsx";
import { PerformBrowser } from "#/components/perform/browser.tsx";
import { Deck } from "#/components/perform/deck.tsx";
import { Mixer } from "#/components/perform/mixer.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { usePlayer } from "#/context/player-context.ts";
import { type Action, useActionState } from "#/lib/action-state.ts";
import {
	type Browse,
	type Control,
	type DeckId,
	onPerformBrowse,
	onPerformState,
	performControl,
	performLoad,
	performStart,
	performStop,
	type Track,
} from "#/lib/api.ts";
import { describeError } from "#/lib/errors.ts";
import { canLoad, deckForLoad, deckNumber, LOAD_LOCK_KEY } from "#/lib/perform.ts";
import { type BrowseCursor, browse, highlightedSong, START_CURSOR } from "#/lib/perform-browse.ts";
import {
	createPerformFeed,
	type PerformFeed,
	PerformFeedContext,
	usePerformValue,
} from "#/lib/perform-feed.ts";
import type { ShortcutId } from "#/lib/shortcuts.ts";
import { type Sort, sortTracks } from "#/lib/track-fields.ts";
import { useBrowseLists, useBrowseSongs } from "#/lib/use-perform-browse.ts";
import { holdShortcuts } from "#/lib/use-shortcuts.ts";
import { useStoredFlag } from "#/lib/use-stored-preference.ts";

/** The player's keys, which would start the normal player under the decks. */
const PLAYER_KEYS: readonly ShortcutId[] = [
	"play",
	"playerPrev",
	"playerNext",
	"shuffle",
	"repeat",
	"mute",
	"queue",
	"waveform",
	"seekBack",
	"seekForward",
	"revealPlaying",
	"addPlaying",
	"taggingNext",
	"taggingPrev",
];

/** Why a refused load was refused, said so the DJ knows what to change. */
const PLAYING_OUT = (deck: DeckId) =>
	`Deck ${deckNumber(deck)} is live: bring its fader down or turn off Load lock`;

/** The last start or stop asked of the engine, so the next goes after it and they land in order. */
let lastTurn: Promise<unknown> = Promise.resolve();

/** Runs `step` once the start or stop asked before it has finished, failed or not. */
function inTurn<T>(step: () => Promise<T>): Promise<T> {
	const next = lastTurn.then(step, step);
	lastTurn = next.catch(() => undefined);
	return next;
}

/**
 * Starts the decks while the page is open and stops them after, with the normal player paused
 * and its keys quiet, and feeds the engine's reports to the page. Null until the decks answer;
 * the error when they cannot start.
 */
function useEngine(feed: PerformFeed): { ready: boolean; error: unknown } {
	const player = usePlayer();
	const pause = useRef(player);
	pause.current = player;
	const [ready, setReady] = useState(false);
	const [error, setError] = useState<unknown>(null);
	useEffect(() => {
		if (pause.current.playing) {
			pause.current.toggle();
		}
		const release = holdShortcuts(PLAYER_KEYS);
		let stopped = false;
		const listening = onPerformState((state) => feed.push(state, performance.now()));
		inTurn(performStart).then(
			(state) => {
				if (!stopped) {
					feed.push(state, performance.now());
					setReady(true);
				}
			},
			(failure: unknown) => !stopped && setError(failure),
		);
		return () => {
			stopped = true;
			release();
			void listening.then((unlisten) => unlisten());
			void inTurn(performStop).catch(() => undefined);
		};
	}, [feed]);
	return { ready, error };
}

/**
 * Sends the page's controls to the engine. A control the engine refuses means it has stopped
 * answering; the last such failure is kept to show.
 */
function useSend(): { send: (control: Control) => void; failure: string | null } {
	const [failure, setFailure] = useState<string | null>(null);
	const send = useCallback((control: Control) => {
		performControl(control).then(
			() => setFailure(null),
			(error: unknown) => setFailure(errorText(error)),
		);
	}, []);
	return { send, failure };
}

/** A failure as the sentence it carries: Tauri rejects with the backend's string. */
function errorText(failure: unknown): string {
	return describeError(failure instanceof Error ? failure.message : String(failure)).title;
}

/** The performance page: two decks and the mixer over the browser. Desktop only. */
export function PerformPage() {
	const feed = useMemo(createPerformFeed, []);
	const { ready, error } = useEngine(feed);
	if (error !== null) {
		return (
			<Page title="Perform">
				<ErrorState
					what="the decks"
					error={error instanceof Error ? error.message : String(error)}
				/>
			</Page>
		);
	}
	return (
		<PerformFeedContext.Provider value={feed}>
			<Performing feed={feed} ready={ready} />
		</PerformFeedContext.Provider>
	);
}

interface LoadRequest {
	deck: DeckId;
	track: Track;
}

function Performing({ feed, ready }: { feed: PerformFeed; ready: boolean }) {
	const { send, failure } = useSend();
	const [lock, setLock] = useStoredFlag(LOAD_LOCK_KEY, true);
	const deckOne = useRef<HTMLElement>(null);
	const deckTwo = useRef<HTMLElement>(null);
	const sections = { one: deckOne, two: deckTwo };
	const run = async ({ deck, track }: LoadRequest) => {
		const report = feed.latest();
		if (report && !canLoad(report.state, deck, lock)) {
			throw new Error(PLAYING_OUT(deck));
		}
		await performLoad(deck, track.id);
	};
	const loads: Record<DeckId, Action<LoadRequest>> = {
		one: useActionState(run),
		two: useActionState(run),
	};
	const load = (deck: DeckId, track: Track) => {
		const section = sections[deck].current;
		void loads[deck].start({ deck, track }, section ? [section] : []);
	};
	const loadHere = (track: Track) => {
		const report = feed.latest();
		load(report ? deckForLoad(report.state, lock) : "one", track);
	};

	const lists = useBrowseLists();
	const [cursor, setCursor] = useState<BrowseCursor>(START_CURSOR);
	const [sort, setSort] = useState<Sort | null>(null);
	const listed = useBrowseSongs(lists[cursor.list]);
	const songs = useMemo(() => sortTracks(listed, sort), [listed, sort]);
	const [page, setPage] = useState(10);
	const paneRefs = { lists: useRef<HTMLDivElement>(null), songs: useRef<HTMLDivElement>(null) };
	const onDeck = usePerformValue(
		(s) => s.tracks,
		[null, null] as const,
		(a, b) => a[0] === b[0] && a[1] === b[1],
	);

	// The controller's browse knob and LOAD buttons, read with what the page shows now.
	const latest = useRef({ cursor, songs, lists, page, load });
	latest.current = { cursor, songs, lists, page, load };
	useEffect(() => {
		const listening = onPerformBrowse((action: Browse) => {
			const now = latest.current;
			if (action.kind === "load") {
				const song = highlightedSong(now.cursor, now.songs);
				if (song) {
					now.load(action.deck, song);
				}
				return;
			}
			setCursor(
				browse(now.cursor, action, {
					lists: now.lists.length,
					songs: now.songs.length,
					page: now.page,
				}),
			);
		});
		return () => void listening.then((unlisten) => unlisten());
	}, []);
	// The keys go to the browser from the start, and its focus follows the highlight's pane.
	useEffect(() => {
		const browser = paneRefs[cursor.pane].current;
		const focus = document.activeElement;
		const inBrowser =
			focus === document.body ||
			focus === paneRefs.lists.current ||
			focus === paneRefs.songs.current;
		if (browser && inBrowser) {
			browser.focus({ preventScroll: true });
		}
	});

	return (
		<Page
			title="Perform"
			meta={<HardwareStatus failure={failure} />}
			actions={
				<span className="flex items-center gap-2 text-sm">
					<span aria-hidden="true">Load lock</span>
					<Switch checked={lock} onChange={setLock} label="Load lock" />
				</span>
			}
			className="flex flex-col overflow-hidden"
		>
			<div
				aria-busy={!ready || undefined}
				className="dark flex shrink-0 bg-neutral-900 text-neutral-200"
			>
				<div className="min-w-0 flex-1">
					<Deck deck="one" error={loadError(loads.one)} send={send} sectionRef={deckOne} />
				</div>
				<div className="border-white/5 border-x bg-neutral-950/60">
					<Mixer send={send} />
				</div>
				<div className="min-w-0 flex-1">
					<Deck deck="two" error={loadError(loads.two)} send={send} sectionRef={deckTwo} />
				</div>
			</div>
			<PerformBrowser
				lists={lists}
				songs={songs}
				cursor={cursor}
				onCursor={setCursor}
				onPage={setPage}
				onLoad={load}
				onLoadHere={loadHere}
				onDeck={onDeck}
				sort={sort}
				onSort={(next) => {
					setSort(next);
					setCursor((was) => ({ ...was, song: 0 }));
				}}
				paneRefs={paneRefs}
				className="min-h-0 flex-1"
			/>
		</Page>
	);
}

/** Why a deck's last load failed, as a sentence; Tauri rejects with the backend's string. */
function loadError(action: Action<LoadRequest>): string | null {
	return action.error === null ? null : errorText(action.error);
}

/**
 * The hardware, only when it needs something done: no controller, or no headphone output to cue
 * on. With both in place it names the sound card the decks play on.
 */
function HardwareStatus({ failure }: { failure: string | null }) {
	const controller = usePerformValue((s) => s.controller, null);
	const output = usePerformValue((s) => s.output?.name ?? null, null);
	const headphones = usePerformValue((s) => s.output?.headphones ?? false, false);
	return (
		<>
			{failure !== null && (
				<span role="alert" className="truncate text-destructive">
					{failure}
				</span>
			)}
			{controller === null && (
				<span className="flex items-center gap-1.5 text-warning [&_svg]:size-3.5">
					<Cable /> Plug in a DDJ-400
				</span>
			)}
			{output !== null && (
				<span className="flex min-w-0 items-center gap-1.5 [&_svg]:size-3.5">
					<Speaker /> <span className="truncate">{output}</span>
				</span>
			)}
			{output !== null && !headphones && (
				<span className="flex items-center gap-1.5 text-warning [&_svg]:size-3.5">
					<Headphones /> No headphone output
				</span>
			)}
		</>
	);
}

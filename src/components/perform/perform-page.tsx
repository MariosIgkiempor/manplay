import { Link, useNavigate } from "@tanstack/react-router";
import { Cable, Headphones, Speaker } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ErrorState, Page } from "#/components/page.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { type Landed, PerformBrowser } from "#/components/perform/browser.tsx";
import { Deck } from "#/components/perform/deck.tsx";
import { Mixer } from "#/components/perform/mixer.tsx";
import { Screen } from "#/components/screen.tsx";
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
import {
	type BrowseCursor,
	browse,
	cursorFor,
	highlightedSong,
	holdOf,
	type ListKey,
	performSearch,
	START_HOLD,
} from "#/lib/perform-browse.ts";
import {
	createPerformFeed,
	type PerformFeed,
	PerformFeedContext,
	usePerformValue,
} from "#/lib/perform-feed.ts";
import type { ShortcutId } from "#/lib/shortcuts.ts";
import { type Sort, sortTracks } from "#/lib/track-fields.ts";
import { setBrowsingLists, useBrowseLists, useBrowseSongs } from "#/lib/use-perform-browse.ts";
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

/**
 * The performance page: two decks and the mixer over the songs of `open`, the list the address
 * names, which the sidebar picks. Desktop only.
 */
export function PerformPage({ open }: { open: ListKey }) {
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
			<Performing feed={feed} ready={ready} open={open} />
		</PerformFeedContext.Provider>
	);
}

interface LoadRequest {
	deck: DeckId;
	track: Track;
}

function Performing({ feed, ready, open }: { feed: PerformFeed; ready: boolean; open: ListKey }) {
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
	// The last song loaded, so its row can show it landed.
	const [landed, setLanded] = useState<Landed | null>(null);
	const loaded = {
		onDone: (_: unknown, { deck, track }: LoadRequest) => setLanded({ deck, song: track.id }),
	};
	const loads: Record<DeckId, Action<LoadRequest>> = {
		one: useActionState(run, loaded),
		two: useActionState(run, loaded),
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
	const [hold, setHold] = useState(START_HOLD);
	const cursor = cursorFor(hold, lists, open);
	const shown = lists[cursor.list];
	const navigate = useNavigate();
	const moveTo = (next: BrowseCursor) => {
		const list = lists[next.list];
		if (list && list !== shown) {
			void navigate({ to: "/perform", search: performSearch(list.key), replace: true });
		}
		setHold(holdOf(next, lists));
	};
	const [sort, setSort] = useState<Sort | null>(null);
	const listed = useBrowseSongs(shown);
	const songs = useMemo(() => sortTracks(listed, sort), [listed, sort]);
	const [page, setPage] = useState(10);
	const listRef = useRef<HTMLDivElement>(null);
	const onDeck = usePerformValue(
		(s) => s.tracks,
		[null, null] as const,
		(a, b) => a[0] === b[0] && a[1] === b[1],
	);

	// The controller's browse knob and LOAD buttons, read with what the page shows now.
	const latest = useRef({ cursor, songs, lists, page, load, moveTo });
	latest.current = { cursor, songs, lists, page, load, moveTo };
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
			now.moveTo(
				browse(now.cursor, action, {
					lists: now.lists.length,
					songs: now.songs.length,
					page: now.page,
				}),
			);
		});
		return () => void listening.then((unlisten) => unlisten());
	}, []);
	// The sidebar's current row holds the highlight while it is in the lists.
	useEffect(() => setBrowsingLists(cursor.pane === "lists"), [cursor.pane]);
	useEffect(() => () => setBrowsingLists(false), []);
	// The keys go to the song list from the start, which takes them in both panes.
	useEffect(() => {
		if (document.activeElement === document.body) {
			listRef.current?.focus({ preventScroll: true });
		}
	});

	return (
		<Screen
			header={
				<PageHeader
					kind={
						shown &&
						shown.kind !== "library" && (
							<Link to="/perform" className="transition-colors hover:text-foreground">
								Perform
							</Link>
						)
					}
					title={shown && shown.kind !== "library" ? shown.name : "Perform"}
					meta={<HardwareStatus failure={failure} />}
					badge={<LoadLock on={lock} onChange={setLock} />}
				/>
			}
			className="flex flex-col overflow-hidden"
		>
			<div
				aria-busy={!ready || undefined}
				className="flex shrink-0 border-hairline border-b bg-well"
			>
				<div className="min-w-0 flex-1">
					<Deck deck="one" error={loadError(loads.one)} send={send} sectionRef={deckOne} />
				</div>
				<div className="border-hairline border-x">
					<Mixer send={send} />
				</div>
				<div className="min-w-0 flex-1">
					<Deck deck="two" error={loadError(loads.two)} send={send} sectionRef={deckTwo} />
				</div>
			</div>
			<PerformBrowser
				songs={songs}
				cursor={cursor}
				lists={lists.length}
				onCursor={moveTo}
				onPage={setPage}
				onLoad={load}
				onLoadHere={loadHere}
				onDeck={onDeck}
				landed={landed}
				sort={sort}
				onSort={(next) => {
					setSort(next);
					setHold((was) => ({ ...was, song: 0 }));
				}}
				listRef={listRef}
				className="flex-1"
			/>
		</Screen>
	);
}

/** Load lock, labelled as the app's other header switches are. */
function LoadLock({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
	const id = useId();
	return (
		<span className="flex items-center gap-2 text-muted-foreground text-xs">
			<label htmlFor={id} className="cursor-pointer">
				Load lock
			</label>
			<Switch id={id} checked={on} onChange={onChange} label="Load lock" />
		</span>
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

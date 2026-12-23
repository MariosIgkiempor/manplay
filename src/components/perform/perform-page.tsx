import { Link, useNavigate } from "@tanstack/react-router";
import { Cable, Headphones } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ErrorState, Page } from "#/components/page.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { type Landed, PerformBrowser } from "#/components/perform/browser.tsx";
import { Deck, StackedWave } from "#/components/perform/deck.tsx";
import { Mixer, SlimMixer } from "#/components/perform/mixer.tsx";
import { OutputPicker } from "#/components/perform/output-picker.tsx";
import { ShortcutsShown } from "#/components/perform/shortcut-cap.tsx";
import { ViewSettings } from "#/components/perform/view-settings.tsx";
import { Screen } from "#/components/screen.tsx";
import { SubtagsChoice } from "#/components/subtags-toggle.tsx";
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
	performStop,
	type Track,
} from "#/lib/api.ts";
import { type DropVerdict, type DropZone, useDropZone } from "#/lib/drag-drop.ts";
import { describeError } from "#/lib/errors.ts";
import { useKeyScope } from "#/lib/keys.ts";
import {
	canLoad,
	deckForLoad,
	deckNumber,
	heardSong,
	LOAD_LOCK_KEY,
	startPerforming,
	startsThePlayer,
} from "#/lib/perform.ts";
import { browse, highlightedSong, type ListKey, performSearch } from "#/lib/perform-browse.ts";
import {
	createPerformFeed,
	type PerformFeed,
	PerformFeedContext,
	usePerformValue,
} from "#/lib/perform-feed.ts";
import { usePerformView } from "#/lib/perform-view.ts";
import { useTracks } from "#/lib/queries.ts";
import { type Sort, sortTracks } from "#/lib/track-fields.ts";
import { TOUR_KEEP_CLEAR } from "#/lib/tutorial-script.ts";
import {
	setBrowsingLists,
	useBrowseHold,
	useBrowseLists,
	useBrowseSongs,
} from "#/lib/use-perform-browse.ts";
import { usePerformKeys } from "#/lib/use-perform-keys.ts";
import { useStoredFlag } from "#/lib/use-stored-preference.ts";
import { useSwapMotion } from "#/lib/use-swap-motion.ts";
import { cn } from "#/lib/utils.ts";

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
	// Offered a key before the player's own (`key-routing.ts`), it takes the player's keys and does
	// nothing with them; a key the song list or a deck's control takes never gets here.
	useKeyScope({
		name: "Perform: the player stays quiet",
		layer: "overlay",
		onKey: startsThePlayer,
	});
	useEffect(() => {
		if (pause.current.playing) {
			pause.current.toggle();
		}
		let stopped = false;
		const listening = onPerformState((state) => feed.push(state, performance.now()));
		inTurn(startPerforming).then(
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
	usePerformKeys(feed, send);
	const [lock, setLock] = useStoredFlag(LOAD_LOCK_KEY, true);
	const [view, setView] = usePerformView();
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
	/** A deck takes one song dragged onto it, unless Load lock holds it. */
	const deckZone = (deck: DeckId): DropZone => ({
		aim: (payload) => {
			if (payload.type !== "songs") {
				return null;
			}
			const report = feed.latest();
			let verdict: DropVerdict = { accepts: true, verb: `Load on deck ${deckNumber(deck)}` };
			if (payload.tracks.length !== 1) {
				verdict = { accepts: false, reason: "A deck takes one song" };
			} else if (report && !canLoad(report.state, deck, lock)) {
				verdict = { accepts: false, reason: PLAYING_OUT(deck) };
			}
			return { side: "into", mark: "area", verdict };
		},
		drop: (payload) => {
			const track = payload.type === "songs" ? payload.tracks[0] : undefined;
			if (track !== undefined) {
				load(deck, track);
			}
			return "zone";
		},
	});
	const zones = { one: useDropZone(deckZone("one")), two: useDropZone(deckZone("two")) };
	const loadHere = (track: Track) => {
		const report = feed.latest();
		load(report ? deckForLoad(report.state, lock) : "one", track);
	};

	const navigate = useNavigate();
	const {
		cursor,
		list: shown,
		latest: latestAt,
		move,
		fold,
	} = useBrowseHold(open, useBrowseLists());
	const [sort, setSort] = useState<Sort | null>(null);
	const { songs: listed, settled } = useBrowseSongs(shown);
	const songs = useMemo(() => sortTracks(listed, sort), [listed, sort]);
	const [page, setPage] = useState(10);
	const listRef = useRef<HTMLDivElement>(null);
	const onDeck = usePerformValue(
		(s) => s.tracks,
		[null, null] as const,
		(a, b) => a[0] === b[0] && a[1] === b[1],
	);
	const liveSong = usePerformValue(heardSong, null);
	// The song the list's matching goes by.
	const library = useTracks().data;
	const playing = useMemo(
		() => library?.find((track) => track.id === liveSong) ?? null,
		[library, liveSong],
	);

	// The controller's browse knob and LOAD buttons. A turn steps from the last turn's place even
	// before the page is drawn again; the sizes it moves within do not change with it.
	const drawn = { songs, list: shown, settled, page, load, move, fold, latestAt };
	const latest = useRef(drawn);
	latest.current = drawn;
	useEffect(() => {
		const listening = onPerformBrowse((action: Browse) => {
			const now = latest.current;
			if (action.kind === "load") {
				const at = now.latestAt();
				// Right after a turn the songs drawn may still be the last list's: none of them is taken.
				const drawnNow = now.settled && at.list?.key === now.list?.key;
				const song = drawnNow && highlightedSong(at.cursor, at.list, now.songs);
				if (song) {
					now.load(action.deck, song);
				}
				return;
			}
			if (now.fold(action)) {
				return;
			}
			const sizes = { songs: now.songs.length, page: now.page };
			now.move((was, lists) => browse(was, action, { ...sizes, lists }));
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

	const wavesIn = useSwapMotion(view.layout);
	const mixerIn = useSwapMotion(view.controls);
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
					badge={
						<span className="flex items-center gap-3">
							{shown?.kind === "smartTag" && (
								<SubtagsChoice
									reach={shown.reach}
									onChange={(reach) =>
										void navigate({
											to: "/perform",
											search: performSearch(shown.playlists[reach].key),
											replace: true,
											resetScroll: false,
										})
									}
								/>
							)}
							<ViewSettings view={view} onChange={setView} />
							<LoadLock on={lock} onChange={setLock} />
						</span>
					}
				/>
			}
			className="flex flex-col sm:overflow-hidden"
		>
			{/* On a short window the decks scroll under the header, so the song list keeps its rows. */}
			<div className="flex min-h-0 shrink flex-col overflow-y-auto">
				{view.layout === "stacked" && (
					<div
						className={cn(
							"flex h-40 shrink-0 flex-col [@media(max-height:700px)]:h-24 divide-y divide-hairline border-hairline border-b bg-background/60",
							wavesIn,
						)}
					>
						<StackedWave deck="one" view={view} send={send} />
						<StackedWave deck="two" view={view} send={send} />
					</div>
				)}
				<ShortcutsShown value={view.shortcuts}>
					<div
						aria-busy={!ready || undefined}
						{...TOUR_KEEP_CLEAR}
						className="flex shrink-0 border-hairline border-b bg-well"
					>
						<div ref={zones.one} className="min-w-0 flex-1">
							<Deck
								deck="one"
								error={loadError(loads.one)}
								send={send}
								sectionRef={deckOne}
								view={view}
							/>
						</div>
						{view.controls === "full" && (
							<div className={cn("border-hairline border-x", mixerIn)}>
								<Mixer send={send} />
							</div>
						)}
						{view.controls === "slim" && (
							<div className={cn("border-hairline border-x", mixerIn)}>
								<SlimMixer send={send} />
							</div>
						)}
						{view.controls === "none" && <div className="border-hairline border-l" />}
						<div ref={zones.two} className="min-w-0 flex-1">
							<Deck
								deck="two"
								error={loadError(loads.two)}
								send={send}
								sectionRef={deckTwo}
								view={view}
							/>
						</div>
					</div>
				</ShortcutsShown>
			</div>
			<PerformBrowser
				songs={songs}
				cursor={cursor}
				song={settled ? highlightedSong(cursor, shown, songs) : undefined}
				onMove={move}
				onFold={fold}
				onPage={setPage}
				onLoad={load}
				onLoadHere={loadHere}
				onDeck={onDeck}
				landed={landed}
				onLandedShown={() => setLanded(null)}
				sort={sort}
				onSort={(next) => {
					setSort(next);
					move((was) => (was.song === 0 ? was : { ...was, song: 0 }));
				}}
				listRef={listRef}
				view={view}
				playing={playing}
				className="min-h-32 flex-1"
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
 * The hardware: the sound card the decks play on, to choose another, and what needs something
 * done: a control or hot cues that did not go through, no controller, or no headphone output.
 */
function HardwareStatus({ failure }: { failure: string | null }) {
	const cuesNotKept = usePerformValue((s) => s.hotCuesNotKept, null);
	const alert = failure ?? cuesNotKept;
	const controller = usePerformValue((s) => s.controller, null);
	const output = usePerformValue((s) => s.output?.name ?? null, null);
	const headphones = usePerformValue((s) => s.output?.headphones ?? false, false);
	return (
		<>
			{alert !== null && (
				<span role="alert" className="truncate text-destructive">
					{alert}
				</span>
			)}
			{controller === null && (
				<span className="flex min-w-0 items-center gap-1.5 text-warning [&_svg]:size-3.5 [&_svg]:shrink-0">
					<Cable /> <span className="truncate">Plug in a DDJ-400</span>
				</span>
			)}
			<OutputPicker />
			{output !== null && !headphones && (
				<span className="flex min-w-0 items-center gap-1.5 text-warning [&_svg]:size-3.5 [&_svg]:shrink-0">
					<Headphones /> <span className="truncate">No headphone output</span>
				</span>
			)}
		</>
	);
}

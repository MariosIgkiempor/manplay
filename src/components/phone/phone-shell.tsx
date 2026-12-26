import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import { Disc3, Ellipsis, ListMusic, RefreshCw, Tags } from "lucide-react";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { CommitWatch } from "#/components/phone/commit-watch.tsx";
import { Launching } from "#/components/phone/launch-mark.tsx";
import { NameSheet } from "#/components/phone/name-sheet.tsx";
import { PhoneDetail } from "#/components/phone/phone-detail.tsx";
import { PhoneMenuSheet } from "#/components/phone/phone-menu-sheet.tsx";
import { PhonePlayer } from "#/components/phone/phone-player.tsx";
import { type Back, PhoneScreen } from "#/components/phone/phone-screen.tsx";
import { PhoneSetup } from "#/components/phone/phone-setup.tsx";
import { PhoneUndo } from "#/components/phone/phone-undo.tsx";
import { SelectionBar } from "#/components/phone/selection-bar.tsx";
import { useCurrentTrack } from "#/components/player-bar.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { PhoneNavContext } from "#/context/phone-nav.ts";
import { SplitSlotContext } from "#/context/split-slot.ts";
import { detailViewKey } from "#/lib/detail-views.ts";
import { PhoneNavigator, STATUS_BAR_TAP, scrollFrontToTop } from "#/lib/phone-navigator.ts";
import { setPhonePlayer, usePhonePlayer } from "#/lib/phone-player-open.ts";
import { PHONE_TABS, type PhoneTab } from "#/lib/phone-tabs.ts";
import { PULL_BACK } from "#/lib/push-stage.ts";
import { useDevice, useLibraryHome, useUnsentChanges } from "#/lib/queries.ts";
import { ScreenNotesContext } from "#/lib/screen-memory.ts";
import { useDragEndsSearch } from "#/lib/use-drag-ends-search.ts";
import { useKeyboard } from "#/lib/use-keyboard-inset.ts";
import { DrawnRowsContext } from "#/lib/use-progressive.ts";
import { useWaitingCount } from "#/lib/use-remote-library.ts";
import { leaveField, useTouchSwipe } from "#/lib/use-touch-swipe.ts";
import { cn } from "#/lib/utils.ts";

const TAB_ICONS: readonly { tab: PhoneTab; icon: ReactNode }[] = [
	{ tab: "library", icon: <Disc3 /> },
	{ tab: "playlists", icon: <ListMusic /> },
	{ tab: "tags", icon: <Tags /> },
	{ tab: "sync", icon: <RefreshCw /> },
	{ tab: "more", icon: <Ellipsis /> },
];

function TabBar({ active, onPress }: { active: PhoneTab; onPress: (tab: PhoneTab) => void }) {
	const unsent = useUnsentChanges().data ?? 0;
	const waiting = useWaitingCount() ?? 0;
	return (
		<nav
			aria-label="Pages"
			className="grid shrink-0 grid-cols-5 border-hairline border-t bg-well/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md"
		>
			{TAB_ICONS.map(({ tab, icon }) => (
				<Link
					key={tab}
					to={PHONE_TABS[tab].to}
					onClick={(e) => {
						// Where a tab goes depends on where it was left.
						e.preventDefault();
						onPress(tab);
					}}
					aria-current={active === tab ? "page" : undefined}
					className={cn(
						"press-squash relative flex h-[3.25rem] flex-col items-center justify-center gap-0.5 text-2xs outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset [&_svg]:size-[1.375rem]",
						active === tab ? "font-semibold text-primary" : "text-muted-foreground",
					)}
				>
					{/* The open tab's icon stands on a pill that grows out from its middle. */}
					<span className="relative grid h-7 w-14 place-items-center">
						<span
							aria-hidden="true"
							className={cn(
								"absolute inset-0 rounded-full bg-primary/12 transition-[scale,opacity] motion-pop",
								active !== tab && "scale-x-50 opacity-0",
							)}
						/>
						<span className="relative grid">{icon}</span>
					</span>
					{PHONE_TABS[tab].label}
					{tab === "sync" && waiting + unsent > 0 && (
						<span
							role="img"
							aria-label={waiting > 0 ? "Something needs you" : "Changes waiting to be sent"}
							className={cn(
								"absolute top-1.5 left-[calc(50%+0.5rem)] z-10 size-2 rounded-full ring-2 ring-well",
								waiting > 0 ? "bg-warning" : "bg-primary",
							)}
						/>
					)}
				</Link>
			))}
		</nav>
	);
}

/** How far what floats over the foot of the page (the player, the undo bar) reaches over the tabs. */
const FLOAT_PROPERTY = "--phone-float";

/** Keeps `--phone-float` on the root element, for the pages and the notes over them to clear it. */
function useFloatHeight() {
	// The element itself, not a ref read once: the stack is only drawn once the library is there.
	const [stack, ref] = useState<HTMLDivElement | null>(null);
	useEffect(() => {
		if (!stack) {
			return;
		}
		const root = document.documentElement.style;
		const watch = new ResizeObserver(() => {
			const height = stack.offsetHeight;
			// The floating stack sits 0.5rem above the tabs.
			root.setProperty(FLOAT_PROPERTY, `${height > 0 ? height + 8 : 0}px`);
		});
		watch.observe(stack);
		return () => {
			watch.disconnect();
			root.removeProperty(FLOAT_PROPERTY);
		};
	}, [stack]);
	return ref;
}

/** The screens between the display's top and the tabs: the page, and the details over it. */
function Screens({
	navigator,
	covered,
	children,
}: {
	navigator: PhoneNavigator;
	/** The full player is over them. */
	covered: boolean;
	children: ReactNode;
}) {
	const detail = useDetail();
	const place = useSyncExternalStore(navigator.subscribe, navigator.place, navigator.place);
	const stage = useRef<HTMLDivElement>(null);
	const page = useRef<HTMLElement>(null);
	const details = useRef<HTMLElement>(null);
	const [tools, setTools] = useState<HTMLElement | null>(null);
	const nav = useMemo(
		() => ({
			tab: place.tab,
			tools,
			header: null,
			leavePage: navigator.leavePage,
			openTab: navigator.pressTab,
		}),
		[place.tab, tools, navigator],
	);
	const viewKey = detail.view && detailViewKey(detail.view);
	const detailNotes = useCallback(() => navigator.detailNotes(viewKey ?? ""), [navigator, viewKey]);
	const backTo = (label: string | null): Back | null =>
		label === null ? null : { label, go: navigator.back };
	const detailBack = backTo(place.detailBack) ?? { label: "Back", go: navigator.back };
	useTouchSwipe(stage, {
		ways: ["right"],
		distance: PULL_BACK,
		edge: "only",
		enabled: !covered && (detail.view !== null || place.pageBack !== null),
		onMove: (_axis, offset) => navigator.pull(offset),
		onRelease: (verdict) => navigator.letGo(verdict.result === "commit"),
	});
	// Every commit of a page or of details, whatever asked for it, goes by the navigator.
	const matches = useRouterState({ select: (s) => s.matches });
	const lend = () => {
		navigator.stage = stage.current;
		navigator.page = page.current;
		navigator.details = details.current;
		navigator.detail = detail;
	};
	return (
		<CommitWatch
			on={[matches, detail.views]}
			before={() => {
				lend();
				navigator.leave(detail.views);
			}}
			after={() => {
				lend();
				navigator.arrive(detail.views);
			}}
		>
			<div ref={stage} className="absolute inset-0 overflow-hidden">
				<PhoneNavContext.Provider value={nav}>
					<PhoneScreen
						ref={page}
						showing={place.page}
						back={backTo(place.pageBack)}
						inert={covered || detail.view !== null}
						onTools={setTools}
					>
						<ScreenNotesContext.Provider value={navigator.pageNotes}>
							{children}
						</ScreenNotesContext.Provider>
					</PhoneScreen>
					{detail.view && (
						<div className="contents" inert={covered}>
							<ScreenNotesContext.Provider value={detailNotes}>
								<PhoneDetail ref={details} view={detail.view} back={detailBack} />
							</ScreenNotesContext.Provider>
						</div>
					)}
				</PhoneNavContext.Provider>
			</div>
		</CommitWatch>
	);
}

/**
 * The app's frame in a window as narrow as a phone: the screens, the small player floating over
 * their foot, and the tabs. The full player covers everything. While a field has the keyboard,
 * the screens have all the room there is over it.
 */
export function PhoneShell({ children }: { children: ReactNode }) {
	const router = useRouter();
	const [navigator] = useState(() => new PhoneNavigator(router));
	const { tab } = useSyncExternalStore(navigator.subscribe, navigator.place, navigator.place);
	const [splitSlot, setSplitSlot] = useState<HTMLElement | null>(null);
	// How far down each long list was drawn, so going back to one finds the row it was left at.
	const [drawnRows] = useState(() => new Map<string, number>());
	const float = useFloatHeight();
	const typing = useKeyboard();
	const device = useDevice();
	const home = useLibraryHome();
	const detailView = useDetail().view;
	const playing = useCurrentTrack() !== null;
	const playerOpen = usePhonePlayer().open && playing;
	useDragEndsSearch();
	useLayoutEffect(() => navigator.follow(), [navigator]);
	useEffect(() => {
		window.addEventListener(STATUS_BAR_TAP, scrollFrontToTop);
		return () => window.removeEventListener(STATUS_BAR_TAP, scrollFrontToTop);
	}, []);
	useEffect(() => {
		// iOS may stop the app once it is left, with what was typed still only in the field.
		const onLeave = () => document.visibilityState === "hidden" && leaveField();
		document.addEventListener("visibilitychange", onLeave);
		return () => document.removeEventListener("visibilitychange", onLeave);
	}, []);
	useEffect(() => {
		// Details opened from the full player would lie under it.
		if (detailView !== null) {
			setPhonePlayer({ open: false });
		}
	}, [detailView]);
	if (device.songs === "streamed") {
		if (home.isPending) {
			return <Launching />;
		}
		if (home.data?.kind === "none") {
			return <PhoneSetup />;
		}
	}
	return (
		<SplitSlotContext.Provider value={splitSlot}>
			<DrawnRowsContext.Provider value={drawnRows}>
				<div className="flex min-h-0 flex-1 flex-col bg-canvas pb-[var(--keyboard,0px)]">
					<div className="relative min-h-0 flex-1">
						<Screens navigator={navigator} covered={playerOpen}>
							{children}
						</Screens>
						<div ref={setSplitSlot} className="contents" />
						<div
							ref={float}
							className={cn(
								"pointer-events-none absolute inset-x-2 bottom-2 z-[41] flex flex-col gap-2 empty:hidden [&>*]:pointer-events-auto",
								typing && !playerOpen && "hidden",
							)}
						>
							{!playerOpen && <PhoneUndo />}
							<div className="empty:hidden" inert={playerOpen}>
								<SelectionBar tab={tab} openTab={navigator.pressTab} />
							</div>
							<PhonePlayer />
						</div>
					</div>
					{!typing && (
						<div className="contents" inert={playerOpen}>
							<TabBar active={tab} onPress={navigator.pressTab} />
						</div>
					)}
				</div>
				<PhoneMenuSheet />
				<NameSheet />
			</DrawnRowsContext.Provider>
		</SplitSlotContext.Provider>
	);
}

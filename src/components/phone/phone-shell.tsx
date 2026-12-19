import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import { ChevronLeft, Disc3, Ellipsis, ListMusic, RefreshCw, Tags } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { PhoneDetail } from "#/components/phone/phone-detail.tsx";
import { PhonePlayer } from "#/components/phone/phone-player.tsx";
import { PhoneSetup } from "#/components/phone/phone-setup.tsx";
import { PhoneSongSheet } from "#/components/phone/phone-song-sheet.tsx";
import { PhoneUndo } from "#/components/phone/phone-undo.tsx";
import { useCurrentTrack } from "#/components/player-bar.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { PhoneNavContext } from "#/context/phone-nav.ts";
import { SplitSlotContext } from "#/context/split-slot.ts";
import { GROW_LAYER_ATTRIBUTE } from "#/lib/grow-card.ts";
import { setPhonePlayer, usePhonePlayer } from "#/lib/phone-player-open.ts";
import { type PhoneTab, phoneTabOf } from "#/lib/phone-tabs.ts";
import { useDevice, useLibraryHome, useUnsentChanges } from "#/lib/queries.ts";
import { useEdgeBack } from "#/lib/use-edge-back.ts";
import { cn } from "#/lib/utils.ts";

const TABS: readonly { tab: PhoneTab; to: string; label: string; icon: ReactNode }[] = [
	{ tab: "library", to: "/", label: "Library", icon: <Disc3 /> },
	{ tab: "playlists", to: "/playlists", label: "Playlists", icon: <ListMusic /> },
	{ tab: "tags", to: "/tags", label: "Tags", icon: <Tags /> },
	{ tab: "sync", to: "/sync", label: "Sync", icon: <RefreshCw /> },
	{ tab: "more", to: "/more", label: "More", icon: <Ellipsis /> },
];

function TabBar() {
	const path = useRouterState({ select: (s) => s.location.pathname });
	const { close } = useDetail();
	const active = phoneTabOf(path);
	const unsent = useUnsentChanges().data ?? 0;
	return (
		<nav
			aria-label="Pages"
			className="grid shrink-0 grid-cols-5 border-hairline border-t bg-well/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md"
		>
			{TABS.map(({ tab, to, label, icon }) => (
				<Link
					key={tab}
					to={to}
					onClick={close}
					aria-current={active === tab ? "page" : undefined}
					className={cn(
						"press-squash relative flex h-[3.25rem] flex-col items-center justify-center gap-1 text-[0.65625rem] outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset [&_svg]:size-[1.375rem]",
						active === tab ? "text-primary" : "text-muted-foreground",
					)}
				>
					{icon}
					{label}
					{tab === "sync" && unsent > 0 && (
						<span
							role="img"
							aria-label="Changes waiting to be sent"
							className="absolute top-1.5 left-[calc(50%+0.5rem)] size-2 rounded-full bg-primary ring-2 ring-well"
						/>
					)}
				</Link>
			))}
		</nav>
	);
}

/** Whether a page is one of the tabs' own, with nothing to go back to. */
const isTabRoot = (path: string) => TABS.some((t) => t.to === path);

/** The tab a page is under. */
const tabOf = (path: string) => TABS.find((t) => t.tab === phoneTabOf(path)) ?? TABS[0];

/** Back to the page this one was opened from, else to its tab's own page. */
function goBack(router: ReturnType<typeof useRouter>, path: string) {
	if (router.history.canGoBack()) {
		router.history.back();
	} else {
		void router.navigate({ to: tabOf(path)?.to ?? "/" });
	}
}

/**
 * The page's round buttons in the nav bar (search, sort, its menu): the accent on a faint disc. An
 * open search takes the whole bar, as on an iPhone.
 */
const NAV_TOOLS = cn(
	"flex min-w-0 shrink-0 items-center justify-end gap-1.5 group-has-[[data-search-open]]/nav:flex-1",
	"[&_button]:h-[2.125rem] [&_button]:min-w-[2.125rem] [&_button]:justify-center [&_button]:rounded-full [&_button]:border-0 [&_button]:bg-foreground/[0.06] [&_button]:px-2 [&_button]:font-semibold [&_button]:text-primary [&_button]:shadow-none [&_button_svg]:size-[1.125rem]",
	// A menu button that names its choice (a sort) shows only its icon here; the words stay its name.
	"[&_button[aria-haspopup=menu]]:gap-0 [&_button[aria-haspopup=menu]]:text-[0px]",
	"[&_search[data-search-open]]:h-[2.125rem] [&_search[data-search-open]]:rounded-full [&_search[data-search-open]]:bg-foreground/[0.06] [&_search[data-search-open]]:px-3 [&_search[data-search-open]_button]:bg-transparent",
);

/**
 * The bar over every page: back to where the page was opened from, the page's title once its large
 * one has scrolled away, and the page's round buttons.
 */
function NavBar({
	path,
	onTools,
	onTitle,
}: {
	path: string;
	onTools: (el: HTMLElement | null) => void;
	onTitle: (el: HTMLElement | null) => void;
}) {
	const router = useRouter();
	const root = isTabRoot(path);
	return (
		<div className="group/nav flex h-11 shrink-0 items-center gap-2 px-3">
			{!root && (
				<button
					type="button"
					onClick={() => goBack(router, path)}
					className="-ml-1.5 flex h-9 shrink-0 items-center rounded-md pr-2 text-[1.0625rem] text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring/60 group-has-[[data-search-open]]/nav:hidden [&_svg]:size-6"
				>
					<ChevronLeft aria-hidden="true" strokeWidth={2.25} />
					{tabOf(path)?.label ?? "Back"}
				</button>
			)}
			<div
				ref={onTitle}
				className="pointer-events-none min-w-0 flex-1 truncate text-center font-semibold text-[0.9375rem] group-has-[[data-search-open]]/nav:hidden"
			/>
			<div ref={onTools} className={NAV_TOOLS} />
		</div>
	);
}

/** How tall what floats over the foot of the page is (the player, the undo bar), as `--phone-float`. */
function useFloatHeight() {
	const [height, setHeight] = useState(0);
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const el = ref.current;
		if (!el) {
			return;
		}
		const watch = new ResizeObserver(() => setHeight(el.offsetHeight));
		watch.observe(el);
		return () => watch.disconnect();
	}, []);
	return { ref, height };
}

/**
 * The app's frame in a window as narrow as a phone: the nav bar, the page, the small player
 * floating over its foot, and the tabs. Details cover the page only, so what plays stays in reach;
 * the full player covers everything.
 */
export function PhoneShell({ children }: { children: ReactNode }) {
	const router = useRouter();
	const path = useRouterState({ select: (s) => s.location.pathname });
	const href = useRouterState({ select: (s) => s.location.href });
	const page = useRef<HTMLDivElement>(null);
	const scroller = useRef<HTMLDivElement>(null);
	const [splitSlot, setSplitSlot] = useState<HTMLElement | null>(null);
	const [tools, setTools] = useState<HTMLElement | null>(null);
	const [title, setTitle] = useState<HTMLElement | null>(null);
	const nav = useMemo(() => ({ tools, title }), [tools, title]);
	const float = useFloatHeight();
	const device = useDevice();
	const home = useLibraryHome();
	const detailView = useDetail().view;
	const playing = useCurrentTrack() !== null;
	const playerOpen = usePhonePlayer().open && playing;
	const covered = detailView !== null || playerOpen;
	useEffect(() => {
		// Details opened from the full player would lie under it.
		if (detailView !== null) {
			setPhonePlayer({ open: false });
		}
	}, [detailView]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new page starts at its top
	useEffect(() => {
		scroller.current?.scrollTo({ top: 0 });
	}, [path]);
	const unset = device.songs === "streamed" && home.data?.kind === "none";
	const waiting = device.songs === "streamed" && home.isPending;
	useEdgeBack(page, {
		// Not while waiting: the page is not there yet to be pulled.
		enabled: !(waiting || unset || covered || isTabRoot(path)),
		go: () => goBack(router, path),
		showing: href,
	});
	if (waiting) {
		return null;
	}
	return (
		<SplitSlotContext.Provider value={splitSlot}>
			<PhoneNavContext.Provider value={nav}>
				<div
					className="flex min-h-0 flex-1 flex-col bg-canvas"
					// The floating stack sits 0.5rem above the tabs.
					style={
						{ "--phone-float": `${float.height > 0 ? float.height + 8 : 0}px` } as CSSProperties
					}
				>
					{/* Pulling the page back from the edge shows the canvas behind it. */}
					<div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
						<div
							ref={page}
							className="flex min-h-0 flex-1 flex-col bg-canvas pt-[env(safe-area-inset-top)]"
						>
							{!unset && (
								<div className="contents" inert={covered}>
									<NavBar path={path} onTools={setTools} onTitle={setTitle} />
								</div>
							)}
							<div
								ref={scroller}
								inert={covered}
								data-phone-scroller=""
								className="@container/main relative flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden overscroll-contain"
								{...{ [GROW_LAYER_ATTRIBUTE]: "" }}
							>
								{unset ? <PhoneSetup /> : children}
							</div>
						</div>
						<div ref={setSplitSlot} className="contents" />
						<div className="contents" inert={playerOpen}>
							<PhoneDetail />
						</div>
						{!unset && (
							<div
								ref={float.ref}
								className="pointer-events-none absolute inset-x-2 bottom-2 z-[41] flex flex-col gap-2 empty:hidden [&>*]:pointer-events-auto"
							>
								<PhoneUndo />
								<PhonePlayer />
							</div>
						)}
					</div>
					{!unset && (
						<div className="contents" inert={playerOpen}>
							<TabBar />
						</div>
					)}
				</div>
				<PhoneSongSheet />
			</PhoneNavContext.Provider>
		</SplitSlotContext.Provider>
	);
}

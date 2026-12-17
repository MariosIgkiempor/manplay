import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import { ArrowLeft, Ellipsis, Library, ListMusic, RefreshCw, Tags } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { PhoneDetail } from "#/components/phone/phone-detail.tsx";
import { PhonePlayer } from "#/components/phone/phone-player.tsx";
import { PhoneSetup } from "#/components/phone/phone-setup.tsx";
import { PhoneUndo } from "#/components/phone/phone-undo.tsx";
import { useCurrentTrack } from "#/components/player-bar.tsx";
import { SyncRequests } from "#/components/sync-flow.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { SplitSlotContext } from "#/context/split-slot.ts";
import { GROW_LAYER_ATTRIBUTE } from "#/lib/grow-card.ts";
import { setPhonePlayer, usePhonePlayer } from "#/lib/phone-player-open.ts";
import { type PhoneTab, phoneTabOf } from "#/lib/phone-tabs.ts";
import { useDevice, useLibraryHome, useUnsentChanges } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

const TABS: readonly { tab: PhoneTab; to: string; label: string; icon: ReactNode }[] = [
	{ tab: "library", to: "/", label: "Library", icon: <Library /> },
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
			className="grid shrink-0 grid-cols-5 border-hairline border-t bg-canvas pb-[env(safe-area-inset-bottom)]"
		>
			{TABS.map(({ tab, to, label, icon }) => (
				<Link
					key={tab}
					to={to}
					onClick={close}
					aria-current={active === tab ? "page" : undefined}
					className={cn(
						"press-squash relative flex h-12 flex-col items-center justify-center gap-0.5 text-[10px] outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset [&_svg]:size-5",
						active === tab ? "text-primary" : "text-muted-foreground",
					)}
				>
					{icon}
					{label}
					{tab === "sync" && unsent > 0 && (
						<span
							role="img"
							aria-label="Changes waiting to be sent"
							className="absolute top-1.5 left-[calc(50%+0.6rem)] size-2 rounded-full bg-primary"
						/>
					)}
				</Link>
			))}
		</nav>
	);
}

/** Back to the page this one was opened from, on pages below a tab's own. */
function BackRow({ path }: { path: string }) {
	const router = useRouter();
	if (TABS.some((t) => t.to === path)) {
		return null;
	}
	const home = TABS.find((t) => t.tab === phoneTabOf(path));
	return (
		<div className="shrink-0 px-2 pt-1">
			<button
				type="button"
				onClick={() =>
					router.history.canGoBack()
						? router.history.back()
						: void router.navigate({ to: home?.to ?? "/" })
				}
				className="flex h-9 items-center gap-1 rounded-md px-2 text-primary text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-4"
			>
				<ArrowLeft /> Back
			</button>
		</div>
	);
}

/**
 * The app's frame in a window as narrow as a phone: the page, a small player and the tabs.
 * Details cover the page only, so what plays stays in reach; the full player covers everything.
 */
export function PhoneShell({ children }: { children: ReactNode }) {
	const path = useRouterState({ select: (s) => s.location.pathname });
	const scroller = useRef<HTMLDivElement>(null);
	const [splitSlot, setSplitSlot] = useState<HTMLElement | null>(null);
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
	if (device.songs === "streamed" && home.isPending) {
		return null;
	}
	return (
		<SplitSlotContext.Provider value={splitSlot}>
			<div className="flex min-h-0 flex-1 flex-col bg-background">
				<div className="relative flex min-h-0 flex-1 flex-col overflow-hidden pt-[env(safe-area-inset-top)]">
					{!unset && (
						<div className="contents" inert={covered}>
							<BackRow path={path} />
						</div>
					)}
					<div
						ref={scroller}
						inert={covered}
						className="@container/main relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain"
						{...{ [GROW_LAYER_ATTRIBUTE]: "" }}
					>
						{unset ? <PhoneSetup /> : children}
					</div>
					<SyncRequests />
					<div ref={setSplitSlot} className="contents" />
					<div className="contents" inert={playerOpen}>
						<PhoneDetail />
					</div>
				</div>
				{!unset && (
					<>
						<PhoneUndo />
						<PhonePlayer />
						<div className="contents" inert={playerOpen}>
							<TabBar />
						</div>
					</>
				)}
			</div>
		</SplitSlotContext.Provider>
	);
}

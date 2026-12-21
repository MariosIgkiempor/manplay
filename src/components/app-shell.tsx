import { type ReactNode, useEffect, useState } from "react";
import { AppShortcuts } from "#/components/app-shortcuts.tsx";
import { CommandPalette } from "#/components/command-palette.tsx";
import { ConfirmHost } from "#/components/confirm-host.tsx";
import { DetailCard } from "#/components/detail-card.tsx";
import { DragLayer } from "#/components/drag-layer.tsx";
import { FilePickerHost } from "#/components/file-picker.tsx";
import { HintLayer } from "#/components/hint-layer.tsx";
import { HistorySwipe } from "#/components/history-swipe.tsx";
import { PaintBar } from "#/components/paint-bar.tsx";
import { PhoneShell } from "#/components/phone/phone-shell.tsx";
import { PlayerBar, PlayerDeck } from "#/components/player-bar.tsx";
import { PlayingPicker } from "#/components/playing-picker.tsx";
import { Sidebar } from "#/components/sidebar.tsx";
import { SplitPane } from "#/components/split-pane.tsx";
import { TagKeysListener } from "#/components/tag-keys-listener.tsx";
import { TextFieldMenu } from "#/components/text-field-menu.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { SplitSlotContext } from "#/context/split-slot.ts";
import { leavePanel, PANE_ATTRIBUTE } from "#/lib/active-pane.ts";
import { GROW_LAYER_ATTRIBUTE } from "#/lib/grow-card.ts";
import { useKeyRouter } from "#/lib/keys.ts";
import { SCREEN_FRAME } from "#/lib/page-layout.ts";
import { PAGE_MOTION_ATTRIBUTE, usePageDirection } from "#/lib/page-transition.ts";
import { useAnalysisResults } from "#/lib/queries.ts";
import { usePageSearchKey } from "#/lib/use-page-search-key.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

/**
 * The app's frame: a computer's, or a phone's when the window is that narrow. What belongs to
 * neither (questions, menus, keys, what is being dragged) is the same in both.
 */
export function Shell({ children }: { children: ReactNode }) {
	useAnalysisResults();
	useKeyRouter();
	usePageSearchKey();
	usePageDirection();
	// Closed, the side panel hands the keys and the status bar back to the page.
	const panelOpen = useDetail().view !== null;
	useEffect(() => {
		if (!panelOpen) {
			leavePanel();
		}
	}, [panelOpen]);
	const phone = usePhoneLayout();
	const Frame = phone ? PhoneShell : DesktopShell;
	return (
		<>
			<Frame>{children}</Frame>
			<CommandPalette />
			<PlayingPicker />
			<AppShortcuts />
			<TagKeysListener />
			<PaintBar />
			<HistorySwipe />
			<FilePickerHost />
			<ConfirmHost />
			<HintLayer />
			<DragLayer />
			<TextFieldMenu />
		</>
	);
}

/** Sidebar, the page's frame and the frames beside it, and the player; the status bar sits below. */
function DesktopShell({ children }: { children: ReactNode }) {
	const [splitSlot, setSplitSlot] = useState<HTMLElement | null>(null);
	return (
		<SplitSlotContext.Provider value={splitSlot}>
			<div className="flex min-h-0 flex-1 flex-col">
				<div className="flex min-h-0 flex-1">
					<Sidebar />
					<div className="flex min-w-0 flex-1 flex-col">
						{/* The page, a page's own second pane and the side panel: each a frame on the canvas. */}
						{/* Clips the frames as they slide in, so they rise from the canvas's edge. */}
						<div className="relative flex min-h-0 min-w-0 flex-1 gap-2 overflow-hidden py-2 pr-2">
							{/* The whole frame moves as the page changes, outline and all. */}
							<div
								className={cn(
									SCREEN_FRAME,
									"relative min-w-0 flex-1 overflow-hidden [view-transition-name:page]",
								)}
								{...{ [PAGE_MOTION_ATTRIBUTE]: "page", [PANE_ATTRIBUTE]: "main" }}
							>
								{/* A page scrolls its own well (`Screen`); one with a layout of its own fills this. */}
								{/* A card grown out of something on the page is laid out in the well, or here. */}
								<div
									className="@container/main relative flex h-full flex-col"
									{...{ [GROW_LAYER_ATTRIBUTE]: "" }}
								>
									{children}
								</div>
							</div>
							<div ref={setSplitSlot} className="contents" />
							<SplitPane />
							<DetailCard />
						</div>
						<PlayerDeck />
					</div>
				</div>
				<PlayerBar />
			</div>
		</SplitSlotContext.Provider>
	);
}

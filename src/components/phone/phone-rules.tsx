import { Sparkles } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { BarButton } from "#/components/phone/phone-buttons.tsx";
import { PhoneSheet, useSheetPresence } from "#/components/phone/phone-sheet.tsx";
import { SmartRulesEditor } from "#/components/smart-playlists.tsx";
import { popupContainer } from "#/components/ui/popup.tsx";
import { SaveSlotContext } from "#/context/status-context.ts";
import type { SmartListing } from "#/lib/api.ts";
import { DRAG_SCROLL } from "#/lib/drag-drop.ts";
import { usePageEdit } from "#/lib/page-edit.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { SCREEN_SCROLLER_ATTRIBUTE } from "#/lib/phone-navigator.ts";
import { describeRules } from "#/lib/smart-rules.ts";
import { cn } from "#/lib/utils.ts";

/**
 * A smart playlist's rules on a phone: what they say in a line over the songs, and a sheet of its
 * own to change them in, up at once for one just made.
 */
export function PhoneRules({ playlist }: { playlist: SmartListing }) {
	const [open, setOpen] = useState(false);
	usePageEdit({ kind: "smart_playlist", id: playlist.id }, "rules", () => setOpen(true));
	const [saveSlot, setSaveSlot] = useState<HTMLElement | null>(null);
	const { drawn, gone } = useSheetPresence(open);
	const body = popupContainer();
	const close = () => setOpen(false);
	return (
		<>
			<button
				type="button"
				onClick={() => setOpen(true)}
				className={cn(
					PAGE_SIDES,
					"flex min-h-14 w-full items-center gap-3 border-hairline border-b py-2.5 text-left text-sm outline-none active:bg-muted/50 focus-visible:bg-muted/50",
				)}
			>
				<Sparkles aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
				<span className="line-clamp-2 min-w-0 flex-1 text-muted-foreground">
					{describeRules(playlist.rules)}
				</span>
				<span className="shrink-0 font-medium text-primary">Edit rules</span>
			</button>
			{drawn &&
				body &&
				createPortal(
					// Over the page and the player, under the menus and lists its controls open.
					<PhoneSheet
						open={open}
						label="Rules"
						onDismiss={close}
						onClosed={gone}
						className="z-[45]"
					>
						<div className="flex min-h-11 shrink-0 items-center gap-2 pr-2 pl-4">
							<h2 className="flex-1 font-semibold text-[1.0625rem]">Rules</h2>
							{/* Why a save failed is read whole here: there is no hint to read the rest in. */}
							<div ref={setSaveSlot} className="min-w-0 [&_.truncate]:whitespace-normal" />
							<BarButton strong onClick={close}>
								Done
							</BarButton>
						</div>
						<div
							{...{ [SCREEN_SCROLLER_ATTRIBUTE]: "" }}
							{...DRAG_SCROLL}
							className={cn(
								PAGE_SIDES,
								"min-h-0 flex-1 overflow-y-auto overscroll-contain pt-2 pb-[calc(env(safe-area-inset-bottom)+2rem)]",
							)}
						>
							<SaveSlotContext.Provider value={saveSlot}>
								<SmartRulesEditor playlist={playlist} />
							</SaveSlotContext.Provider>
						</div>
					</PhoneSheet>,
					body,
				)}
		</>
	);
}

import { useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { DetailBody } from "#/components/detail-content.tsx";
import { FrameFooterSlot } from "#/components/form-frame.tsx";
import { PanelBar } from "#/components/panel-header.tsx";
import { PhoneSheet } from "#/components/phone/phone-sheet.tsx";
import { type DetailView, useDetail } from "#/context/detail-context.ts";
import { detailLabel, detailViewKey } from "#/lib/detail-views.ts";
import type { Way } from "#/lib/touch-swipe.ts";
import { useSongSteps } from "#/lib/use-song-steps.ts";
import { PUSH_SONG, useSwipeAway } from "#/lib/use-swipe-away.ts";

/**
 * Details (a song, an album, a review) on a phone: a page of their own above the small player. A
 * song's are pushed aside for the next or the previous song of their list, like its Previous and
 * Next buttons.
 */
export function PhoneDetail() {
	const detail = useDetail();
	const { close } = detail;
	const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
	const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
	const [footerSlot, setFooterSlot] = useState<HTMLElement | null>(null);
	const slots = useMemo(
		() => ({ title: titleSlot, actions: actionsSlot, footer: footerSlot }),
		[titleSlot, actionsSlot, footerSlot],
	);
	const open = detail.view !== null;
	// While it sinks away it keeps showing what it held.
	const [shown, setShown] = useState<DetailView | null>(null);
	if (detail.view !== null && detail.view !== shown) {
		setShown(detail.view);
	}
	const scroller = useRef<HTMLDivElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const key = shown ? detailViewKey(shown) : null;
	const song = shown?.kind === "song" ? shown : null;
	const steps = useSongSteps(song?.trackId ?? null, song?.list);
	const ways: Way[] = [];
	if (steps.prev) {
		ways.push("right");
	}
	if (steps.next) {
		ways.push("left");
	}
	useSwipeAway(scroller, content, {
		ways,
		distance: PUSH_SONG,
		edge: "never",
		enabled: open,
		go: (way) => steps.go(way === "left" ? 1 : -1),
		showing: key ?? "",
		enter: true,
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: another thing starts at its top
	useEffect(() => {
		scroller.current?.scrollTo({ top: 0 });
	}, [key]);

	const path = useRouterState({ select: (s) => s.location.pathname });
	const openRef = useRef(open);
	openRef.current = open;
	// biome-ignore lint/correctness/useExhaustiveDependencies: closes when the page changes
	useEffect(() => {
		if (openRef.current) {
			close();
		}
	}, [path, close]);

	if (!shown) {
		return null;
	}
	return (
		<PhoneSheet
			open={open}
			label={detailLabel(shown)}
			onDismiss={close}
			back={{ go: detail.canGoBack ? detail.back : close, showing: key ?? "" }}
			onClosed={() => setShown(null)}
			className="absolute"
		>
			<div className="border-hairline border-b py-1 pr-1">
				<PanelBar
					canGoBack={detail.canGoBack}
					onBack={detail.back}
					onClose={close}
					closeLabel="Close"
					onTitleSlot={setTitleSlot}
					onActionsSlot={setActionsSlot}
				/>
			</div>
			<div
				ref={scroller}
				className="@container/split min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-5 pt-5 pb-6"
			>
				<div ref={content}>
					<DetailBody view={shown} slots={slots} />
				</div>
			</div>
			<FrameFooterSlot onSlot={setFooterSlot} className="border-hairline border-t px-3 pb-2" />
		</PhoneSheet>
	);
}

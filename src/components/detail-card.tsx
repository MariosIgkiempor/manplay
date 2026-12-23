import { useRouterState } from "@tanstack/react-router";
import { Pin } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { DetailBody } from "#/components/detail-content.tsx";
import { FrameFooterSlot } from "#/components/form-frame.tsx";
import { PanelBar } from "#/components/panel-header.tsx";
import { Button } from "#/components/ui/button.tsx";
import { GrowCard } from "#/components/ui/grow-card.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { type OpenedCard, withShown } from "#/lib/detail-cards.ts";
import { detailLabel } from "#/lib/detail-views.ts";
import { pinIntoPane } from "#/lib/use-pane-presence.ts";

/**
 * Details as a card grown out of whatever opened them: a song from its row, an album from its
 * tile, a review from its button. The card has the side panel's top bar (Back, the view's own
 * buttons, Close) and a pin, which moves it into the side panel to stay beside the page.
 */
export function DetailCard(): ReactNode {
	const detail = useDetail();
	const { close, view, opened, origin } = detail;
	const open = view !== null && !detail.pinned;
	// The one on show, and those still shrinking back, which keep showing what they held.
	const [cards, setCards] = useState<readonly OpenedCard[]>([]);
	const shown = open ? withShown(cards, { view, origin, opened }) : cards;
	if (shown !== cards) {
		setCards(shown);
	}
	// Pinned, the view is in the side panel at once: there is nothing to shrink back.
	if (detail.pinned && cards.length > 0) {
		setCards([]);
	}

	// A card belongs to the page it grew on.
	const path = useRouterState({ select: (state) => state.location.pathname });
	const openRef = useRef(open);
	openRef.current = open;
	// biome-ignore lint/correctness/useExhaustiveDependencies: closes when the page changes
	useEffect(() => {
		if (openRef.current) {
			close();
		}
	}, [path, close]);

	return cards.map((card) => (
		<ViewCard
			key={card.id}
			card={card}
			open={open && card.opened === opened}
			onClosed={() => setCards((now) => now.filter((other) => other.id !== card.id))}
		/>
	));
}

function ViewCard({
	card,
	open,
	onClosed,
}: {
	card: OpenedCard;
	open: boolean;
	onClosed: () => void;
}) {
	const detail = useDetail();
	const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
	const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
	const [footerSlot, setFooterSlot] = useState<HTMLElement | null>(null);
	const slots = useMemo(
		() => ({ title: titleSlot, actions: actionsSlot, footer: footerSlot }),
		[titleSlot, actionsSlot, footerSlot],
	);
	// As it was when it closed: Back does not go from the bar while the card shrinks.
	const canGoBack = useRef(false);
	if (open) {
		canGoBack.current = detail.canGoBack;
	}
	return (
		<GrowCard
			open={open}
			originElement={card.origin.element}
			originBox={card.origin.box}
			onClose={detail.close}
			onClosed={onClosed}
			label={detailLabel(card.view)}
			pane="panel"
			width={card.width}
			className="@container/split px-5 pt-5"
			footer={<FrameFooterSlot onSlot={setFooterSlot} />}
			bar={
				<PanelBar
					canGoBack={canGoBack.current}
					onBack={detail.back}
					onClose={detail.close}
					closeLabel="Close"
					onTitleSlot={setTitleSlot}
					onActionsSlot={setActionsSlot}
					extra={
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label="Pin beside the page"
							data-hint="Keep this open beside the page, in the side panel"
							onClick={(e) => {
								const frame = e.currentTarget.closest("[data-grow-card]")?.firstElementChild;
								if (frame) {
									pinIntoPane(frame);
								}
								detail.pin();
							}}
						>
							<Pin />
						</Button>
					}
				/>
			}
		>
			<DetailBody view={card.view} slots={slots} />
		</GrowCard>
	);
}

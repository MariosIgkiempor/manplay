import { ArrowLeft, Play, X } from "lucide-react";
import type { ReactNode } from "react";
import { PageHeader } from "#/components/page-header.tsx";
import { Button } from "#/components/ui/button.tsx";
import { PanelBarTitle, useHasPanelBar } from "#/context/panel-bar.tsx";
import { usePlayer } from "#/context/player-context.ts";
import type { Track } from "#/lib/api.ts";
import { GROW_HERO_ATTRIBUTE } from "#/lib/grow-card.ts";
import { FIGURE } from "#/lib/vinyl.ts";

/** The artwork frame every panel header uses, so songs, albums and artists line up. */
export const PANEL_ART = "size-full rounded-lg shadow-lg ring-1 ring-foreground/10";

interface Props {
	/** What is shown, e.g. "Album" or "Genre", with an optional icon. */
	kind?: ReactNode;
	title: string;
	subtitle?: ReactNode;
	meta?: ReactNode;
	art?: ReactNode;
	tracks: readonly Track[];
	/** Buttons beside Play. */
	actions?: ReactNode;
	/** A status in the top right corner, e.g. whether it is synced. */
	badge?: ReactNode;
	/** Figures with an icon each (length, tempo, key), after the other figures. */
	facts?: readonly Fact[];
	/** Tabs on the header's bottom edge. */
	tabs?: ReactNode;
	/** Inside other content (e.g. a drive's playlist): no band of its own. */
	plain?: boolean;
}

export interface Fact {
	icon: ReactNode;
	/** The figure, set in mono; or a mark of its own, such as a key chip. */
	label: ReactNode;
	/** What the figure is, on hover. */
	title: string;
}

/** Figures with icons, after the other figures. */
function Facts({ facts }: { facts: readonly Fact[] }) {
	return (
		<dl className="contents">
			{facts.map((f) => (
				<div key={f.title} className="flex items-center gap-1" data-hint={f.title}>
					<dt className="sr-only">{f.title}</dt>
					<span aria-hidden="true" className="[&_svg]:size-3.5">
						{f.icon}
					</span>
					<dd className={FIGURE}>{f.label}</dd>
				</div>
			))}
		</dl>
	);
}

/** The shared header in a panel (song, album, artist, tag value): art, title, Play and figures. */
export function PanelHeader({
	kind,
	title,
	subtitle,
	meta,
	art,
	tracks,
	actions,
	badge,
	facts,
	tabs,
	plain = false,
}: Props) {
	const player = usePlayer();
	// In the side panel its top bar says what is shown ("Song", "Album") and the name stays beside
	// the art; elsewhere the kind sits above the name as usual.
	const inBar = useHasPanelBar() && !plain && kind !== undefined;
	return (
		<>
			{inBar && (
				<PanelBarTitle>
					<span className="flex items-center gap-2 [&_svg]:size-4 [&_svg]:text-muted-foreground">
						{kind}
					</span>
				</PanelBarTitle>
			)}
			<PageHeader
				variant={plain ? "plain" : "panel"}
				art={
					art && (
						// Where a cover flying in from a tile or a row lands (`GrowCard`).
						<div
							className="size-24 shrink-0 rounded-lg @lg/split:size-28 @xl/split:size-44"
							{...{ [GROW_HERO_ATTRIBUTE]: "" }}
						>
							{art}
						</div>
					)
				}
				kind={inBar ? undefined : kind}
				badge={badge}
				title={title}
				subtitle={subtitle}
				meta={
					(meta !== undefined || (facts && facts.length > 0)) && (
						<>
							{meta}
							{facts && facts.length > 0 && <Facts facts={facts} />}
						</>
					)
				}
				tabs={tabs}
				actions={
					<>
						<Button
							size="icon"
							aria-label="Play"
							disabled={tracks.length === 0}
							onClick={() => player.play(tracks, 0)}
						>
							<Play />
						</Button>
						{actions}
					</>
				}
			/>
		</>
	);
}

/** Top bar of the drawer and the left split: Back when there is history, and Close. */
export function PanelBar({
	canGoBack,
	onBack,
	onClose,
	closeLabel,
	onTitleSlot,
	onActionsSlot,
	extra,
}: {
	canGoBack: boolean;
	onBack: () => void;
	onClose: () => void;
	closeLabel: string;
	/** Where the content puts its title (`PanelBarTitle`). */
	onTitleSlot?: (el: HTMLElement | null) => void;
	/** Where the content puts its buttons (`PanelBarActions`). */
	onActionsSlot?: (el: HTMLElement | null) => void;
	/** Buttons of the bar's own, just before Close. */
	extra?: ReactNode;
}) {
	return (
		<div className="flex h-9 shrink-0 items-center gap-1 px-2">
			{canGoBack && (
				<Button variant="ghost" size="icon-sm" aria-label="Back" onClick={onBack}>
					<ArrowLeft />
				</Button>
			)}
			<div
				ref={onTitleSlot}
				className="min-w-0 flex-1 truncate pl-2 font-medium text-muted-foreground text-sm"
			/>
			<div ref={onActionsSlot} className="flex shrink-0 items-center gap-1 empty:hidden" />
			{extra}
			<Button variant="ghost" size="icon-sm" aria-label={closeLabel} onClick={onClose}>
				<X />
			</Button>
		</div>
	);
}

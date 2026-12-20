import { ArrowLeft, Ellipsis, Play, X } from "lucide-react";
import { type ReactNode, useContext } from "react";
import { createPortal } from "react-dom";
import { PageHeader, PHONE_SEGMENTS } from "#/components/page-header.tsx";
import { RoundButton } from "#/components/phone/phone-buttons.tsx";
import { Button } from "#/components/ui/button.tsx";
import { PanelBarActions, PanelBarTitle, useHasPanelBar } from "#/context/panel-bar.tsx";
import { usePhoneNav } from "#/context/phone-nav.ts";
import { usePlayer } from "#/context/player-context.ts";
import { TrackOrderContext } from "#/context/track-order.ts";
import type { Track } from "#/lib/api.ts";
import { GROW_HERO_ATTRIBUTE } from "#/lib/grow-card.ts";
import { songs } from "#/lib/library-changes.ts";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";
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
	/** The figure in words, where a phone, which has no hover, could not tell what it counts. */
	words?: string;
}

/** Figures with icons, after the other figures. */
function Facts({ facts }: { facts: readonly Fact[] }) {
	const phone = usePhoneLayout();
	return (
		<dl className="contents">
			{facts.map((f) => (
				<div key={f.title} className="flex items-center gap-1" data-hint={f.title}>
					<dt className="sr-only">{f.title}</dt>
					{!(phone && f.words) && (
						<span aria-hidden="true" className="[&_svg]:size-3.5">
							{f.icon}
						</span>
					)}
					<dd className={FIGURE}>{(phone && f.words) || f.label}</dd>
				</div>
			))}
		</dl>
	);
}

/**
 * The shared header of details (song, album, artist, tag value): art, title, Play and figures. A
 * phone puts it over the sheet that holds the rest, as a page's.
 */
export function PanelHeader(props: Props) {
	const over = usePhoneNav()?.header;
	return over && !props.plain ? (
		createPortal(<PhonePanelHeader {...props} />, over)
	) : (
		<CardPanelHeader {...props} />
	);
}

/** In a card, the side panel, or inside other content. */
function CardPanelHeader({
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

/**
 * The header of details on a phone, as a page's: the large title, then the art with who and what
 * it is beside it, Play at the end of that row, and the tabs as a segmented control. Its `⋯` in the
 * nav bar is what holding it in a list gives.
 */
function PhonePanelHeader({
	title,
	subtitle,
	meta,
	art,
	tracks,
	actions,
	badge,
	facts = [],
	tabs,
}: Props) {
	const player = usePlayer();
	const order = useContext(TrackOrderContext);
	const label = tracks.length === 1 ? title : `${title} · ${songs(tracks.length)}`;
	return (
		<header>
			{tracks.length > 0 && (
				<PanelBarActions>
					<RoundButton
						label={`More for ${title}`}
						onPress={() =>
							openPhoneMenu({ kind: "songs", menu: { tracks, label, order, noGoTo: true } })
						}
						className="order-last"
					>
						<Ellipsis />
					</RoundButton>
				</PanelBarActions>
			)}
			<h1
				className={cn(
					typeScale.screenTitle,
					"line-clamp-3 text-balance break-words py-0.5 text-3xl leading-[1.1]",
				)}
			>
				{title}
			</h1>
			<div className="mt-2.5 flex items-center gap-4">
				{art && <div className="size-24 shrink-0">{art}</div>}
				<div className="min-w-0 flex-1 space-y-1.5 text-muted-foreground text-sm">
					{subtitle !== undefined && <div className="truncate">{subtitle}</div>}
					{meta !== undefined && <div className="min-w-0 text-sm">{meta}</div>}
					<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
						<Facts facts={facts} />
						{badge}
					</div>
					{actions}
				</div>
				{tracks.length > 0 && (
					<button
						type="button"
						aria-label="Play"
						onClick={() => player.play(tracks, 0)}
						className="press-squash grid size-11 shrink-0 place-items-center self-end rounded-full bg-primary text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-5"
					>
						<Play aria-hidden="true" fill="currentColor" strokeWidth={0} />
					</button>
				)}
			</div>
			{tabs && <div className={cn("mt-3", PHONE_SEGMENTS)}>{tabs}</div>}
		</header>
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

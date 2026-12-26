import { type Ref, useMemo, useRef, useState } from "react";
import { DetailBody } from "#/components/detail-content.tsx";
import { FrameFooterSlot } from "#/components/form-frame.tsx";
import { type Back, PhoneScreen } from "#/components/phone/phone-screen.tsx";
import type { DetailView } from "#/context/detail-context.ts";
import { PhoneNavContext, usePhoneNav } from "#/context/phone-nav.ts";
import { SaveSlotContext } from "#/context/status-context.ts";
import { detailLabel, detailViewKey } from "#/lib/detail-views.ts";
import { NAV_TITLE_LINE } from "#/lib/nav-title-line.ts";
import type { Way } from "#/lib/touch-swipe.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { useSongSteps } from "#/lib/use-song-steps.ts";
import { PUSH_SONG, useSwipeAway } from "#/lib/use-swipe-away.ts";
import { cn } from "#/lib/utils.ts";

/** The large title of details that only name themselves, whatever size they ask for in a bar. */
const LARGE_TITLE = cn(
	typeScale.screenTitle,
	"text-balance text-[1.75rem] leading-[1.15] [&>span]:block [&>span]:whitespace-normal [&>span]:text-[length:inherit] [&>span]:[font:inherit] [&_svg]:hidden",
);

/**
 * The sheet under the header, as a page's. What it holds is made for a panel: the sides are the
 * panel's, which some of it runs past to the edges, and a list of songs does here; songs that come
 * first fill the sheet from its top, in the colour a list has, by moving over its padding and
 * painting the rest of it. The sheet does not ask itself what it holds (`:has`): WebKit misses the
 * answer changing once the songs are read.
 */
const SHEET = cn(
	"flex-1 overflow-clip rounded-t-[1.375rem] bg-background px-5 pt-5 pb-[calc(var(--phone-float,0px)+1.5rem)] [&_[aria-multiselectable]]:-mx-5 [&_[data-inner-bar]]:-mx-5 [&_[data-inner-bar]]:bg-well",
	"[&>div>div>[data-song-list]:first-child]:-mt-5 [&>div>div>[data-song-list]:first-child]:shadow-[0_0_0_100vmax_var(--color-well)]",
	"[&_:first-child:has(>[data-inner-bar])]:-mt-5 [&_:first-child:has(>[data-inner-bar])]:bg-well [&_:first-child:has(>[data-inner-bar])]:shadow-[0_0_0_100vmax_var(--color-well)]",
	// The screen comes in as a whole; its content does not rise in as well, nor on the way back to it.
	"[&>.fold-in]:animate-none!",
);

/**
 * Details (a song, an album, a review) on a phone: a screen of their own over the page, under the
 * small player. A song's are pushed aside for the next or the previous song of their list, like
 * its Previous and Next buttons.
 */
export function PhoneDetail({
	ref,
	view,
	back,
}: {
	ref: Ref<HTMLElement>;
	view: DetailView;
	back: Back;
}) {
	const nav = usePhoneNav();
	const [title, setTitle] = useState<HTMLElement | null>(null);
	const [header, setHeader] = useState<HTMLElement | null>(null);
	const [tools, setTools] = useState<HTMLElement | null>(null);
	const [footer, setFooter] = useState<HTMLElement | null>(null);
	const [saveSlot, setSaveSlot] = useState<HTMLElement | null>(null);
	const slots = useMemo(() => ({ title, actions: tools, footer }), [title, tools, footer]);
	const ownNav = useMemo(() => nav && { ...nav, tools, header }, [nav, tools, header]);
	const scroller = useRef<HTMLDivElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const song = view.kind === "song" ? view : null;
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
		go: (way) => steps.go(way === "left" ? 1 : -1),
		showing: detailViewKey(view),
		enter: true,
	});
	return (
		<PhoneNavContext.Provider value={ownNav}>
			<SaveSlotContext.Provider value={saveSlot}>
				<PhoneScreen
					ref={ref}
					showing={detailViewKey(view)}
					label={detailLabel(view)}
					back={back}
					onTools={setTools}
					onSaveSlot={setSaveSlot}
					scroller={scroller}
					className="@container/split"
					foot={
						<FrameFooterSlot
							onSlot={setFooter}
							className="border-hairline border-t bg-well px-2 pt-1 pb-[calc(var(--phone-float,0px)+0.5rem)]"
						/>
					}
				>
					<div ref={content} className="flex flex-1 flex-col">
						<div className="px-4 pb-3 has-[h1:empty]:hidden">
							{/* biome-ignore lint/a11y/useHeadingContent: the details put their name in it */}
							<h1 ref={setTitle} className={cn(LARGE_TITLE, NAV_TITLE_LINE)} />
						</div>
						<div ref={setHeader} className="px-4 pb-4 empty:hidden" />
						<div className={SHEET}>
							<DetailBody view={view} slots={slots} />
						</div>
					</div>
				</PhoneScreen>
			</SaveSlotContext.Provider>
		</PhoneNavContext.Provider>
	);
}

import { type ReactNode, useState } from "react";
import { FrameFooterSlot } from "#/components/form-frame.tsx";
import { FrameFooterContext } from "#/context/frame-footer.ts";
import { GROW_LAYER_ATTRIBUTE } from "#/lib/grow-card.ts";
import { LIST_BAR_ROOM } from "#/lib/list-bar.ts";
import { LIST_EDGE } from "#/lib/list-edge-motion.ts";
import { PHONE_CONTROLS, SCREEN_WELL } from "#/lib/page-layout.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { cn } from "#/lib/utils.ts";

/**
 * A screen: one frame (the app shell draws its edge) whose top is the page's header, and one
 * well inset into it that holds everything else and scrolls. Content runs to the well's edges:
 * groups are full-width `Group`s split by hairlines, lists and tables reach both sides. Nothing in
 * the well draws a card round a group.
 *
 * A `FormFooter` anywhere in the well, outside a `Group`, sits on the frame under the well, the
 * way a dialog holds its answers, so its buttons stay put while the well scrolls.
 *
 * On a phone the window scrolls, not the well: the header sits on the background and the well is
 * a sheet under it, edge to edge with rounded top corners. A sheet that holds groups is a step
 * darker, so each group reads as an inset list on it. The sheet runs on under the player that
 * floats over the foot of the page (`--phone-float`), so its last row can scroll clear of it.
 */
export function Screen({
	header,
	children,
	className,
}: {
	/** None for a screen that only says why there is nothing to show. */
	header?: ReactNode;
	children: ReactNode;
	/** For the well: e.g. `flex flex-col` for a screen whose content fills it. */
	className?: string | undefined;
}) {
	const [footer, setFooter] = useState<HTMLElement | null>(null);
	return (
		<main
			className={cn(
				"flex flex-col max-sm:flex-1 sm:h-full sm:min-h-0 sm:px-bezel sm:pb-bezel",
				header === undefined && "sm:pt-bezel",
			)}
		>
			{header}
			<div
				// The scrollbar's lane is there with nothing to scroll, so a list that is filtered keeps its
				// place; `scrollbar-gutter` does not hold it in WebKit for scrollbars styled as ours are.
				// Positioned, so a switch's hidden input scrolls with the well instead of past it.
				className={cn(
					SCREEN_WELL,
					LIST_BAR_ROOM,
					"@container/main relative z-10 sm:min-h-0 sm:flex-1 scroll-pt-(--list-bar-room) sm:overflow-y-scroll sm:overscroll-contain",
					"max-sm:flex-1 max-sm:overflow-clip max-sm:rounded-t-[1.375rem] max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[var(--phone-float,0px)] max-sm:shadow-none max-sm:has-[[data-group]]:bg-background",
					className,
				)}
				data-list-scroller=""
				{...{ [GROW_LAYER_ATTRIBUTE]: "" }}
			>
				<FrameFooterContext.Provider value={footer}>{children}</FrameFooterContext.Provider>
			</div>
			<FrameFooterSlot
				onSlot={setFooter}
				className="max-sm:sticky max-sm:bottom-[var(--phone-float,0px)] max-sm:z-20 max-sm:border-hairline max-sm:border-t max-sm:bg-well/95 max-sm:backdrop-blur-md sm:-mb-bezel sm:pb-1"
			/>
		</main>
	);
}

/**
 * A group of rows inside a well, full-width: a spec sheet. On a wide well the label is a column
 * on the left (its name in the wide face, its action) and the rows sit beside it; on a narrow one
 * the label sits above the rows. Without a title the rows take the whole width, which is right
 * wherever they name themselves.
 *
 * A `FormFooter` inside a group ends its rows.
 *
 * On a phone a group is an inset list, as in an iPhone's settings: its name in small capitals
 * over a rounded box that holds its rows.
 */
export function Group({
	title,
	titleHidden = false,
	icon,
	count,
	description,
	action,
	children,
	className,
	rowsClassName,
}: {
	title?: string | undefined;
	/** Name the group for screen readers only, where a tab or heading already says it. */
	titleHidden?: boolean;
	/** A mark before the title, e.g. the logo of the service the group sets up. */
	icon?: ReactNode;
	/** How many the group holds, after its title. */
	count?: number | undefined;
	description?: ReactNode;
	action?: ReactNode;
	children: ReactNode;
	className?: string | undefined;
	/** For the rows: e.g. padding for content that is not rows. */
	rowsClassName?: string | undefined;
}) {
	const named = title !== undefined && !titleHidden;
	const labelled = named || Boolean(description) || Boolean(action);
	return (
		<section
			aria-label={title}
			data-group=""
			className={cn(
				"border-hairline border-b last:border-b-0 max-sm:border-b-0 max-sm:last:pb-6",
				className,
			)}
		>
			<div className="@container/group">
				<div className="grid @3xl/group:grid-cols-[13.75rem_minmax(0,1fr)]">
					{labelled && (
						<div className="min-w-0 px-5 pt-3.5 pb-3 @3xl/group:pb-4 max-sm:px-8 max-sm:pt-4.5 max-sm:pb-2">
							{named && (
								<h2
									className={cn(
										typeScale.groupTitle,
										"flex min-w-0 items-center gap-2",
										"max-sm:font-mono max-sm:font-normal max-sm:text-[0.65625rem] max-sm:text-muted-foreground max-sm:uppercase max-sm:leading-4 max-sm:tracking-caps max-sm:font-stretch-normal max-sm:[&_svg]:size-3.5",
									)}
								>
									{icon}
									<span className="min-w-0 break-words max-sm:truncate">{title}</span>
									{count !== undefined && (
										<span className="font-mono font-normal text-muted-foreground text-xs tabular-nums font-stretch-normal">
											{count.toLocaleString()}
										</span>
									)}
								</h2>
							)}
							{description && (
								<div className="mt-1 max-w-prose text-pretty text-muted-foreground text-xs leading-relaxed">
									{description}
								</div>
							)}
							{action && (
								<div className={cn("mt-3 flex flex-wrap items-center gap-2", PHONE_CONTROLS)}>
									{action}
								</div>
							)}
						</div>
					)}
					<div
						{...LIST_EDGE}
						className={cn(
							"@container/rows min-w-0 divide-y divide-hairline",
							// A footer ending the rows keeps their sides, as `FieldRow` does.
							"*:data-[slot=form-footer]:px-5 max-sm:*:data-[slot=form-footer]:px-4",
							labelled
								? "border-hairline border-t @3xl/group:border-t-0 @3xl/group:border-l"
								: "@3xl/group:col-span-2 max-sm:mt-4",
							"max-sm:mx-4 max-sm:overflow-hidden max-sm:rounded-xl max-sm:border max-sm:border-hairline max-sm:bg-well",
							rowsClassName,
						)}
					>
						<FrameFooterContext.Provider value={null}>{children}</FrameFooterContext.Provider>
					</div>
				</div>
			</div>
		</section>
	);
}

/**
 * One setting in a group: its name and a sentence on what it does on the left, the control on the
 * right. In a narrow group the control drops under the words.
 */
export function FieldRow({
	label,
	description,
	htmlFor,
	children,
	align = "start",
}: {
	label: ReactNode;
	description?: ReactNode;
	/** The id of the control, so a click on the name reaches it. */
	htmlFor?: string | undefined;
	children?: ReactNode;
	/** `start` puts the name on the line of the control's own words; `center` is for a lone switch or button. */
	align?: "start" | "center";
}) {
	const Label = htmlFor ? "label" : "p";
	return (
		<div
			className={cn(
				"grid gap-x-6 gap-y-3 px-5 py-3.5 @xl/rows:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] max-sm:gap-x-4 max-sm:px-4 max-sm:py-3",
				// On a phone a lone switch or button sits at the row's end, as in an iPhone's settings.
				align === "start"
					? "items-baseline"
					: "items-center max-sm:min-h-14 max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:py-1.5",
				PHONE_CONTROLS,
			)}
		>
			<div className="min-w-0">
				<Label htmlFor={htmlFor} className="block font-medium text-sm">
					{label}
				</Label>
				{description && (
					<div className="mt-0.5 max-w-prose text-pretty text-muted-foreground text-xs leading-relaxed">
						{description}
					</div>
				)}
			</div>
			{children && (
				<div
					className={cn(
						"flex min-w-0 flex-wrap items-center gap-2 @xl/rows:justify-end",
						align === "center" && "max-sm:justify-end",
					)}
				>
					{children}
				</div>
			)}
		</div>
	);
}

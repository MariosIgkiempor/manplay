import { createContext, type ReactNode, useContext, useState } from "react";
import { Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { When } from "#/components/when.tsx";
import { LIST_EDGE } from "#/lib/list-edge-motion.ts";
import { PAGE_SIDES, ROWS } from "#/lib/page-layout.ts";
import { cn } from "#/lib/utils.ts";

/**
 * What happened, newest first, as moments split by hairlines: the History page, a song's edits,
 * what each sync brought, the runs of a sync or an import. The frame is the same everywhere; what
 * a moment holds is the page's own:
 *
 * ```tsx
 * <Timeline.Day label={day.label}>
 *   <Timeline.Moment count="7 edits"><Device {...by} /> <When at={at} /></Timeline.Moment>
 *   <Timeline.Subject icon={<Tag />} name="Deep">…</Timeline.Subject>
 * </Timeline.Day>
 * ```
 */
export function Timeline({ children }: { children: ReactNode }) {
	return (
		<div {...LIST_EDGE} className={ROWS}>
			{children}
		</div>
	);
}

/** A day's moments on a page, the day a column beside them; a `When` in it says the time of day. */
function TimelineDay({ label, children }: { label: string; children: ReactNode }) {
	return (
		<Group title={label}>
			<When.InDay>{children}</When.InDay>
		</Group>
	);
}

/**
 * A day's moments inside a list or a group, the day a quiet heading over them; a `When` in it
 * says the time of day.
 */
function TimelineInlineDay({ label, children }: { label: string; children: ReactNode }) {
	return (
		<section aria-label={label}>
			<h2
				className={cn(PAGE_SIDES, "bg-muted/30 py-1.5 font-medium text-muted-foreground text-xs")}
			>
				{label}
			</h2>
			<When.InDay>{children}</When.InDay>
		</section>
	);
}

/**
 * Who and when, at the head of a moment (`<Device />` and `<When />`), then how much it holds
 * and what can be done about it, such as Undo.
 */
function TimelineMoment({
	count,
	action,
	children,
}: {
	count?: string | undefined;
	action?: ReactNode;
	children: ReactNode;
}) {
	return (
		<div className="flex items-center gap-2 text-sm">
			<div className="min-w-0 flex-1 truncate">{children}</div>
			{count !== undefined && (
				<span className="shrink-0 text-muted-foreground text-xs tabular-nums">{count}</span>
			)}
			{action}
		</div>
	);
}

/** What a part of a moment is about (a song, a tag, a playlist) by its mark and name, over it. */
function TimelineSubject({
	icon,
	name,
	children,
}: {
	icon: ReactNode;
	name: ReactNode;
	children: ReactNode;
}) {
	return (
		<div className="space-y-1">
			<div className="flex min-w-0 items-center gap-2 text-sm">
				<span aria-hidden="true" className="shrink-0 text-muted-foreground [&_svg]:size-3.5">
					{icon}
				</span>
				{name}
			</div>
			<div className="pl-5.5">{children}</div>
		</div>
	);
}

const ExpandContext = createContext<{ open: boolean; toggle: () => void } | null>(null);

function useExpand() {
	const expand = useContext(ExpandContext);
	if (expand === null) {
		throw new Error("Timeline.Toggle and Timeline.Opened go inside <Timeline.Expand>");
	}
	return expand;
}

/**
 * More of a moment on request: `Timeline.Toggle` shows and hides it, `Timeline.Opened` holds
 * it, wherever each sits inside.
 */
function TimelineExpand({ children }: { children: ReactNode }) {
	const [open, setOpen] = useState(false);
	return (
		<ExpandContext.Provider value={{ open, toggle: () => setOpen(!open) }}>
			{children}
		</ExpandContext.Provider>
	);
}

/** The press that shows what `Timeline.Opened` holds, saying `show`, then `hide`. */
function TimelineToggle({ show, hide }: { show: string; hide: string }) {
	const { open, toggle } = useExpand();
	return (
		<Button variant="ghost" size="xs" className="-ml-2" aria-expanded={open} onClick={toggle}>
			{open ? hide : show}
		</Button>
	);
}

/** What shows while the moment is expanded. */
function TimelineOpened({ children }: { children: ReactNode }) {
	return useExpand().open && children;
}

Timeline.Day = TimelineDay;
Timeline.InlineDay = TimelineInlineDay;
Timeline.Moment = TimelineMoment;
Timeline.Subject = TimelineSubject;
Timeline.Expand = TimelineExpand;
Timeline.Toggle = TimelineToggle;
Timeline.Opened = TimelineOpened;

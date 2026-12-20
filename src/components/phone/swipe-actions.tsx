import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { MenuAction, MenuEntry } from "#/components/menu.tsx";
import { feel } from "#/lib/haptics.ts";
import { reducedMotion, TRAVEL_MOTION } from "#/lib/motion.ts";
import { SCREEN_SCROLLER_ATTRIBUTE } from "#/lib/phone-navigator.ts";
import { draggedTo, follow, useTouchSwipe } from "#/lib/use-touch-swipe.ts";
import { cn } from "#/lib/utils.ts";

/** One action behind a row: a short word on the button, the whole of it as its name. */
export interface SwipeAction {
	label: string;
	/** The word on the button, when `label` is too long for it. */
	short?: string | undefined;
	icon?: ReactNode;
	tone: "primary" | "ok" | "destructive";
	onSelect: () => void;
}

/** The main things to do from a row's menu: the first of its rows, and the one that removes. */
export function swipesOf(entries: readonly MenuEntry[]): SwipeAction[] {
	const actions = entries.filter(
		(e): e is MenuAction => typeof e === "object" && e !== null && !("items" in e),
	);
	const [main] = actions;
	const remove = actions.find((e) => e.destructive);
	return [
		main && !main.disabled && { ...main, tone: "primary" as const },
		remove &&
			!remove.disabled && {
				...remove,
				short: remove.label.split(/[ …]/)[0],
				tone: "destructive" as const,
			},
	].filter((a) => typeof a === "object");
}

const TONE: Record<SwipeAction["tone"], string> = {
	primary: "bg-primary text-primary-foreground",
	ok: "bg-success text-success-foreground",
	destructive: "bg-destructive text-destructive-foreground",
};

/** How wide each action's button is, in pixels. */
const ACTION_PX = 74;

/** Opening one row's actions closes the others', as in an iPhone's lists. */
const opened = new EventTarget();

function draw(actions: HTMLElement | null, shown: boolean) {
	if (actions) {
		actions.style.opacity = shown ? "1" : "0";
	}
}

const SWIPE_ROW_ATTRIBUTE = "data-swipe-row";
const CONTROL = "a, button, input, textarea, [role=tab]";

/**
 * Whether a touch away from an open row is for something outside the list (a bar, a tab, the small
 * player): that acts, as the row closes. On another row, or on nothing, it only closes the row.
 */
export function actsWhileOpen(target: EventTarget | null, row: Element): boolean {
	if (!(target instanceof Element) || target.closest(`[${SWIPE_ROW_ATTRIBUTE}]`)) {
		return false;
	}
	const screen = row.closest(`[${SCREEN_SCROLLER_ATTRIBUTE}]`);
	return target.closest(CONTROL) !== null || (screen !== null && !screen.contains(target));
}

/**
 * Takes `row` from where the finger left it to `to` pixels along. Once it is shut the actions are
 * not drawn: their colour would show as a hairline around a list's rounded corner.
 */
function settle(row: HTMLElement, actions: HTMLElement | null, to: number) {
	const from = draggedTo(row);
	const target = `${to}px 0`;
	row.style.translate = to === 0 ? "" : target;
	draw(actions, true);
	const hideIfShut = () => draw(actions, row.style.translate !== "");
	if (!reducedMotion() && from !== target) {
		row.animate([{ translate: from }, { translate: target }], TRAVEL_MOTION).onfinish = hideIfShut;
	} else {
		hideIfShut();
	}
}

/**
 * A row that slides left under a finger to show its actions at its end. Let go past halfway it
 * stays open; a tap on the row or a swipe back closes it. The actions are buttons all along, so a
 * screen reader or a keyboard reaches them without the swipe, and focusing one opens the row.
 * Without actions it is the row as it is.
 */
export function SwipeActions({
	actions,
	locked = false,
	children,
}: {
	actions: readonly SwipeAction[];
	/** Swiping does nothing for now, such as while songs are chosen. */
	locked?: boolean;
	children: ReactNode;
}) {
	if (actions.length === 0) {
		return children;
	}
	return (
		<Swipeable actions={actions} locked={locked}>
			{children}
		</Swipeable>
	);
}

function Swipeable({
	actions,
	locked,
	children,
}: {
	actions: readonly SwipeAction[];
	locked: boolean;
	children: ReactNode;
}) {
	const id = useId();
	const area = useRef<HTMLDivElement>(null);
	const row = useRef<HTMLDivElement>(null);
	const buttons = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	const width = actions.length * ACTION_PX;
	/** Whether letting go now would open or close it, so passing that point is felt once. */
	const past = useRef(false);
	useTouchSwipe(area, {
		enabled: !locked,
		ways: open ? ["right"] : ["left"],
		distance: width / 2,
		edge: "never",
		onMove: (axis, offset) => {
			const commits = Math.abs(offset) >= width / 2 && offset > 0 === open;
			if (commits && !past.current) {
				feel("tick");
			}
			past.current = commits;
			draw(buttons.current, true);
			follow(row.current, axis, Math.max(-width * 1.2, Math.min(0, (open ? -width : 0) + offset)));
		},
		onRelease: (verdict) => {
			past.current = false;
			const next = verdict.result === "commit" ? verdict.way === "left" : open;
			if (next === open && row.current) {
				settle(row.current, buttons.current, open ? -width : 0);
			}
			setOpen(next);
		},
	});
	const first = useRef(true);
	useLayoutEffect(() => {
		if (first.current) {
			first.current = false;
			return;
		}
		if (row.current) {
			settle(row.current, buttons.current, open ? -width : 0);
		}
		if (open) {
			opened.dispatchEvent(new CustomEvent("open", { detail: id }));
		}
	}, [open, width, id]);
	useEffect(() => {
		const onOpen = (e: Event) => (e as CustomEvent).detail !== id && setOpen(false);
		opened.addEventListener("open", onOpen);
		return () => opened.removeEventListener("open", onOpen);
	}, [id]);
	useEffect(() => {
		const el = area.current;
		if (!(open && el)) {
			return;
		}
		// While open, a touch anywhere else closes it. In the list it does nothing more: no tap,
		// scroll or hold. Focus leaving it closes it too.
		const outside = (target: EventTarget | null) =>
			!(target instanceof Node && el.contains(target));
		const onPointer = (e: PointerEvent) =>
			outside(e.target) && !actsWhileOpen(e.target, el) && e.stopPropagation();
		const onTouch = (e: TouchEvent) => {
			if (outside(e.target)) {
				if (!actsWhileOpen(e.target, el)) {
					e.preventDefault();
					e.stopPropagation();
				}
				setOpen(false);
			}
		};
		const onFocusOut = (e: FocusEvent) => outside(e.relatedTarget) && setOpen(false);
		document.addEventListener("pointerdown", onPointer, true);
		document.addEventListener("touchstart", onTouch, { capture: true, passive: false });
		el.addEventListener("focusout", onFocusOut);
		return () => {
			document.removeEventListener("pointerdown", onPointer, true);
			document.removeEventListener("touchstart", onTouch, true);
			el.removeEventListener("focusout", onFocusOut);
		};
	}, [open]);
	return (
		<div ref={area} className="relative overflow-hidden" {...{ [SWIPE_ROW_ATTRIBUTE]: "" }}>
			<div ref={buttons} className="absolute inset-y-0 right-0 flex opacity-0">
				{actions.map((action) => (
					<button
						key={action.label}
						type="button"
						aria-label={action.label}
						onFocus={() => setOpen(true)}
						onClick={() => {
							setOpen(false);
							action.onSelect();
						}}
						className={cn(
							"flex flex-col items-center justify-center gap-1 font-semibold text-[0.8125rem] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-5",
							TONE[action.tone],
						)}
						style={{ width: ACTION_PX }}
					>
						{action.icon}
						{action.short ?? action.label}
					</button>
				))}
			</div>
			<div
				ref={row}
				className="relative z-10 bg-well"
				onClickCapture={(e) => {
					// While open, a tap on the row only closes it.
					if (open) {
						e.preventDefault();
						e.stopPropagation();
						setOpen(false);
					}
				}}
			>
				{children}
			</div>
		</div>
	);
}

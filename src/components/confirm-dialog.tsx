import {
	type CSSProperties,
	type KeyboardEvent as ReactKeyboardEvent,
	type ReactNode,
	type RefObject,
	useCallback,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "#/components/ui/button.tsx";
import {
	type ActionAnchor,
	currentActionAnchor,
	litBoxes,
	showLeaving,
} from "#/lib/action-anchor.ts";
import { type Box, type BubblePosition, bubblePosition } from "#/lib/bubble-position.ts";
import { useExitGhost } from "#/lib/exit-ghost.ts";
import { tabWithin, useFocusInside } from "#/lib/focus-trap.ts";
import {
	type CardPlace,
	PLAIN_REACH,
	placeInWindow,
	type Reach,
	type ScreenBox,
} from "#/lib/grow-card.ts";
import { boxOf } from "#/lib/grow-motion.ts";
import { useModalKeys } from "#/lib/keys.ts";
import {
	type Handoff,
	hideOrigin,
	leaveHandoff,
	type MorphLook,
	type MorphParts,
	morphClose,
	morphFade,
	morphLook,
	morphOpen,
	showOrigin,
	takeHandoff,
	turnedOrigin,
} from "#/lib/morph.ts";
import { reducedMotion } from "#/lib/motion.ts";
import { DIALOG_BACKDROP, DIALOG_FRAME, WELL } from "#/lib/page-layout.ts";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { useGrowFromAction } from "#/lib/use-grow-from-action.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

/** Stands in for the card where it does not grow from the middle of the window. */
const NO_CARD = { current: null };

/** Until it has its place the card is not seen, but can take focus, as nothing `invisible` can. */
const UNPLACED = "opacity-0";

/** The space kept clear round the thing a question is about, so its own edge still shows. */
const SPOTLIGHT_PAD = 3;

/** The outline of one hole, starting and ending at its top-left corner. */
function holePoints(box: Box): string {
	const left = box.left - SPOTLIGHT_PAD;
	const top = box.top - SPOTLIGHT_PAD;
	const right = box.left + box.width + SPOTLIGHT_PAD;
	const bottom = box.top + box.height + SPOTLIGHT_PAD;
	return [
		[left, top],
		[right, top],
		[right, bottom],
		[left, bottom],
		[left, top],
	]
		.map(([x, y]) => `${x}px ${y}px`)
		.join(", ");
}

/**
 * A backdrop with a hole over each of `boxes`, so the things being asked about stay lit. Each
 * hole is reached from the corner and left back to it, so the joining lines enclose nothing.
 */
function spotlightClip(boxes: readonly Box[]): string {
	const holes = boxes.map((box) => `${holePoints(box)}, 0 0`).join(", ");
	return `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${holes})`;
}

/** Where the card goes beside `anchor`, and the point it grows out of. */
function placeCard(anchor: ActionAnchor, card: HTMLElement): BubblePosition & { origin: string } {
	const size = { width: card.offsetWidth, height: card.offsetHeight };
	const placed = bubblePosition(
		anchor.box,
		size,
		{ width: window.innerWidth, height: window.innerHeight },
		"bottom",
	);
	const pointX = anchor.box.left + anchor.box.width / 2 - placed.left;
	const originX = Math.max(0, Math.min(size.width, pointX));
	return { ...placed, origin: `${originX}px ${placed.side === "bottom" ? "0" : "100%"}` };
}

type Placed = ReturnType<typeof placeCard>;

/** A card beside its anchor sits where it was placed, growing out of the anchor's side. */
function anchoredCardStyle(placed: Placed | null): CSSProperties {
	return {
		position: "fixed",
		left: placed?.left ?? 0,
		top: placed?.top ?? 0,
		...(placed ? { transformOrigin: placed.origin } : {}),
	};
}

/** Its size, and how it comes in: hidden until placed, then sliding off the anchor's side. */
function cardLook(anchored: boolean, placed: Placed | null): string {
	if (!anchored) {
		return "w-[28rem] max-w-[calc(100%-2rem)]";
	}
	// No transitions: `motion-pop` times every property, which would slide the card from where it
	// is first laid out (the window's corner) to where it is placed.
	return cn(
		"w-[22rem] max-w-[calc(100%-1rem)] shadow-xl motion-pop transition-none",
		placed === null && cn(UNPLACED, "animate-none"),
		placed?.side === "bottom" && "slide-in-from-top-1",
		placed?.side === "top" && "slide-in-from-bottom-1",
	);
}

/**
 * A question's frame: a title, a body and a footer row. Escape or a click outside cancels. It
 * opens as a card beside the thing the user just acted on (or `anchor`), which is outlined; the
 * window behind is not dimmed. With nothing acted on just now (`anchor` null, or a question
 * that opens by itself) it opens in the middle of the window, grown from there, over a dimmed one.
 */
interface DialogProps {
	title: string;
	children?: ReactNode;
	footer: ReactNode;
	onCancel: () => void;
	/** Where the question sits; left out, beside what the user just acted on. */
	anchor?: ActionAnchor | null | undefined;
	/** Marks the lit thing in the destructive colour: what the answer will remove. */
	destructive?: boolean;
	/**
	 * Off, the question opens beside what was pressed instead of the pressed button turning into
	 * it (see `morph.ts`). A question not opened from a button always opens beside it or centred.
	 */
	morph?: boolean;
}

export function Dialog({ morph = true, ...props }: DialogProps) {
	const phone = usePhoneLayout();
	// Taken once, as the question opens: the button it grows out of, or the card it follows on. A
	// phone asks every question at its foot, whatever was pressed.
	const [origin] = useState(() => (morph && !phone ? morphOrigin(props.anchor) : null));
	if (origin) {
		return <MorphDialog {...props} origin={origin} />;
	}
	return phone ? <FootDialog {...props} /> : <PlacedDialog {...props} />;
}

/** The card sinks back below the screen it rose from. */
const SINK: Keyframe[] = [{ translate: "0 0" }, { translate: "0 110%" }];

/** A question on a phone: a card that rises at the foot of the screen, its answers under the thumb. */
function FootDialog({ title, children, footer, onCancel }: Omit<DialogProps, "morph">) {
	const overlay = useExitGhost(SINK);
	const card = useRef<HTMLDivElement>(null);
	useQuestionKeys(card, onCancel);
	return createPortal(
		<div ref={overlay} className="fixed inset-0 z-[70]">
			<div
				aria-hidden="true"
				onClick={onCancel}
				className="absolute inset-0 animate-in bg-black/35 fade-in-0 duration-200 motion-reduce:animate-none"
			/>
			<div
				ref={card}
				role="dialog"
				aria-modal="true"
				aria-label={title}
				tabIndex={-1}
				data-exit
				className="absolute inset-x-2 bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] flex max-h-[80dvh] animate-in flex-col rounded-3xl border border-foreground/10 bg-background p-1.5 shadow-2xl outline-none slide-in-from-bottom motion-pop transition-none motion-reduce:animate-none"
			>
				<div className={`${WELL} min-h-0 space-y-1.5 overflow-y-auto rounded-[1.125rem] p-4`}>
					<div className="break-words font-semibold text-[1.0625rem] leading-snug">{title}</div>
					{children && <div className="text-pretty text-muted-foreground text-sm">{children}</div>}
				</div>
				<div className="px-1 pt-2 pb-1" onKeyDownCapture={ignoreHeldKey}>
					{footer}
				</div>
			</div>
		</div>,
		document.body,
	);
}

/**
 * While a question is open the keyboard is its own: focus comes into its card (onto the answer that
 * asks for it) and Tab keeps to it, Escape answers no, and the page's keys wait.
 */
function useQuestionKeys(card: RefObject<HTMLElement | null>, onCancel: () => void) {
	useModalKeys("question", (e) => {
		if (e.key !== "Escape") {
			return tabWithin(card.current, e);
		}
		onCancel();
		return true;
	});
	useFocusInside(card);
}

/** A key still held from opening the question does not answer it. */
function ignoreHeldKey(e: ReactKeyboardEvent) {
	if (e.repeat) {
		e.preventDefault();
	}
}

function PlacedDialog({
	title,
	children,
	footer,
	onCancel,
	anchor: given,
	destructive = false,
}: Omit<DialogProps, "morph">) {
	const overlay = useExitGhost();
	const card = useRef<HTMLDivElement>(null);
	// Taken once, as the question opens: later presses are on the question itself.
	const [anchor] = useState(() => (given === undefined ? currentActionAnchor() : given));
	const [placed, setPlaced] = useState<Placed | null>(null);
	useGrowFromAction(anchor === null ? card : NO_CARD);
	useQuestionKeys(card, onCancel);
	useLayoutEffect(() => {
		if (anchor && card.current) {
			setPlaced(placeCard(anchor, card.current));
		}
	}, [anchor]);

	const anchored = anchor !== null;
	const lit = anchor ? litBoxes(anchor) : [];
	return createPortal(
		<div
			ref={overlay}
			className={cn("fixed inset-0 z-50", !anchored && "flex items-center justify-center")}
		>
			<div
				aria-hidden="true"
				onMouseDown={onCancel}
				className={anchored ? "absolute inset-0" : DIALOG_BACKDROP}
				style={lit.length > 0 ? { clipPath: spotlightClip(lit) } : undefined}
			/>
			{placed &&
				lit.map((box) => (
					<div
						key={`${box.left},${box.top}`}
						aria-hidden="true"
						className={cn(
							"pointer-events-none fixed animate-in rounded-lg ring-2 fade-in-0 duration-200 motion-reduce:animate-none",
							destructive ? "ring-destructive/70" : "ring-primary/70",
						)}
						style={{
							left: box.left - SPOTLIGHT_PAD,
							top: box.top - SPOTLIGHT_PAD,
							width: box.width + SPOTLIGHT_PAD * 2,
							height: box.height + SPOTLIGHT_PAD * 2,
						}}
					/>
				))}
			{/* The question sits in a well; its answers sit on the frame below it. */}
			<div
				ref={card}
				role="dialog"
				aria-modal="true"
				aria-label={title}
				tabIndex={-1}
				data-exit
				style={anchored ? anchoredCardStyle(placed) : undefined}
				className={cn(DIALOG_FRAME, "p-1 outline-none", cardLook(anchored, placed))}
			>
				<div className={`${WELL} space-y-1.5 p-4`}>
					<div className="break-words font-medium text-sm">{title}</div>
					{children && <div className="text-pretty text-muted-foreground text-sm">{children}</div>}
				</div>
				<div className="px-2 pt-2 pb-1" onKeyDownCapture={ignoreHeldKey}>
					{footer}
				</div>
			</div>
		</div>,
		document.body,
	);
}

/** What a morphing question grows out of: the button pressed, or one already turned into a card. */
function morphOrigin(given: ActionAnchor | null | undefined): HTMLElement | null {
	if (reducedMotion()) {
		return null;
	}
	const turned = turnedOrigin();
	if (turned) {
		return turned;
	}
	const anchor = given === undefined ? currentActionAnchor() : given;
	const target = anchor?.target;
	return target instanceof HTMLElement && target.matches("button") && target.isConnected
		? target
		: null;
}

/** A card that follows on from another starts at its corner. */
const SAME_CORNER: Reach = { x: 0, y: 0 };

/** The card's width: as wide as an anchored question. */
const MORPH_WIDTH_PX = 352;

function morphParts(root: ParentNode): MorphParts | null {
	const card = root.querySelector<HTMLElement>("[data-morph-card]");
	const shell = root.querySelector<HTMLElement>("[data-morph-shell]");
	const body = root.querySelector<HTMLElement>("[data-morph-body]");
	return card && shell && body ? { card, shell, body } : null;
}

/**
 * When the question goes: a question taking its place grows out of it; otherwise a copy of it is
 * left on the page to shrink back into the button, which then shows again. `look` is how it was drawn
 * as it went.
 */
function morphAway(overlay: HTMLElement, origin: HTMLElement, look: MorphLook | null) {
	const parts = morphParts(overlay);
	const left: Handoff = {
		origin,
		overlay,
		card: parts ? boxOf(parts.card) : boxOf(origin),
		at: performance.now(),
		taken: false,
	};
	leaveHandoff(left);
	const copy = overlay.cloneNode(true);
	queueMicrotask(() => {
		// Still in the page means React only re-ran its refs (StrictMode does that in development).
		if (overlay.isConnected || !(copy instanceof HTMLElement) || left.taken) {
			return;
		}
		copy.inert = true;
		copy.style.pointerEvents = "none";
		copy.setAttribute("aria-hidden", "true");
		for (const part of copy.querySelectorAll("[role]")) {
			part.removeAttribute("role");
		}
		document.body.appendChild(copy);
		const copyParts = morphParts(copy);
		if (!copyParts) {
			copy.remove();
			showOrigin(origin);
			return;
		}
		if (!origin.isConnected) {
			showOrigin(origin);
			morphFade(copyParts, look ?? morphLook(copyParts)).then(
				() => copy.remove(),
				() => copy.remove(),
			);
			return;
		}
		showOrigin(origin);
		morphClose(copyParts, look ?? morphLook(copyParts), boxOf(origin)).then(
			() => copy.remove(),
			() => copy.remove(),
		);
	});
}

/**
 * A question the pressed button turns into: the card covers the button, so a second press lands
 * on the question's title, and the answers below take presses once the card has settled.
 */
function MorphDialog({
	title,
	children,
	footer,
	onCancel,
	origin,
}: Omit<DialogProps, "morph"> & { origin: HTMLElement }) {
	const card = useRef<HTMLDivElement>(null);
	const shell = useRef<HTMLDivElement>(null);
	const body = useRef<HTMLDivElement>(null);
	// The card this one follows on from, when it is the next step of the same question.
	const before = useRef<ScreenBox | null>(null);
	const [placed, setPlaced] = useState<CardPlace | null>(null);
	const [settled, setSettled] = useState(false);
	const look = useRef<MorphLook | null>(null);
	const overlay = useCallback(
		(element: HTMLElement | null) =>
			element ? () => morphAway(element, origin, look.current) : undefined,
		[origin],
	);
	useQuestionKeys(card, onCancel);
	useLayoutEffect(() => {
		if (card.current) {
			// Kept from the first run: StrictMode re-runs this after the card's own ref cleanup has
			// left a handoff that is still on the page, which takes nothing.
			before.current ??= takeHandoff(origin, performance.now())?.card ?? null;
			const size = { width: window.innerWidth, height: window.innerHeight };
			const at = before.current ?? boxOf(origin);
			// The next step keeps the corner of the card before it; a new card reaches round the button.
			const reach = before.current ? SAME_CORNER : PLAIN_REACH;
			setPlaced(placeInWindow(at, size, MORPH_WIDTH_PX, card.current.offsetHeight, reach));
		}
	}, [origin]);
	useLayoutEffect(() => {
		if (!(placed && card.current && shell.current && body.current)) {
			return;
		}
		hideOrigin(origin);
		const parts = { card: card.current, shell: shell.current, body: body.current };
		const from = before.current;
		const animations = morphOpen(parts, from ?? boxOf(origin), from !== null);
		animations[0]?.finished.then(
			() => setSettled(true),
			() => undefined,
		);
		return () => {
			// Read before they are cancelled, which puts the card at rest: `overlay` lets go after this.
			look.current = morphLook(parts);
			for (const animation of animations) {
				animation.cancel();
			}
		};
	}, [placed, origin]);

	return createPortal(
		<div ref={overlay} className="fixed inset-0 z-50 max-sm:z-[70]">
			<div aria-hidden="true" onMouseDown={onCancel} className="absolute inset-0" />
			<div
				ref={card}
				role="dialog"
				aria-modal="true"
				aria-label={title}
				tabIndex={-1}
				data-morph-card
				style={{ position: "fixed", left: placed?.left ?? 0, top: placed?.top ?? 0 }}
				className={cn(
					"w-[22rem] max-w-[calc(100%-1rem)] outline-none",
					placed === null && UNPLACED,
				)}
			>
				<div
					ref={shell}
					aria-hidden="true"
					data-morph-shell
					className="absolute inset-0 origin-top-left rounded-2xl border border-foreground/10 bg-background shadow-xl"
				/>
				<div ref={body} data-morph-body className="relative p-1">
					<div className={`${WELL} space-y-1.5 p-4`}>
						<div className="break-words font-medium text-sm">{title}</div>
						{children && (
							<div className="text-pretty text-muted-foreground text-sm">{children}</div>
						)}
					</div>
					{/* Until the card settles, a press or a held key is still the one that opened it. */}
					<div
						className={cn("px-2 pt-2 pb-1", !settled && "pointer-events-none")}
						onClickCapture={(e) => {
							if (!settled) {
								e.preventDefault();
								e.stopPropagation();
							}
						}}
						onKeyDownCapture={(e) => {
							if (!settled || e.repeat) {
								e.preventDefault();
							}
						}}
					>
						{footer}
					</div>
				</div>
			</div>
		</div>,
		document.body,
	);
}

/**
 * Yes/no question, opened beside the button, row or menu it was asked from (see
 * `action-anchor.ts`). Escape or a click outside cancels.
 */
export function ConfirmDialog({
	title,
	children,
	confirmLabel,
	destructive = false,
	busy = false,
	extra,
	morph = true,
	confirmTour,
	onCancel,
	onConfirm,
}: {
	title: string;
	children?: ReactNode;
	confirmLabel: string;
	/** The tutorial's name for the button that confirms. */
	confirmTour?: TourTarget | undefined;
	destructive?: boolean;
	busy?: boolean;
	onCancel: () => void;
	onConfirm: () => void;
	/** A further choice, between Cancel and the confirm button. */
	extra?: ReactNode;
	/** Off, the question opens beside the button instead of the button turning into it. */
	morph?: boolean;
}) {
	// Taken once, as the question opens: later presses are on the question itself.
	const [anchor] = useState(() => currentActionAnchor());
	return (
		<Dialog
			title={title}
			onCancel={onCancel}
			anchor={anchor}
			destructive={destructive}
			morph={morph}
			footer={
				// One above the other on a phone, the answer over Cancel, each as wide as a thumb needs.
				<div className="flex justify-end gap-2 max-sm:flex-col-reverse max-sm:[&>button]:h-12 max-sm:[&>button]:rounded-xl max-sm:[&>button]:text-md">
					<Button variant="ghost" onClick={onCancel}>
						Cancel
					</Button>
					{extra}
					<Button
						variant={destructive ? "destructive" : "default"}
						onClick={() => {
							if (destructive) {
								showLeaving(anchor);
							}
							onConfirm();
						}}
						disabled={busy}
						autoFocus
						className="min-w-0 max-w-full"
						{...(confirmTour === undefined ? {} : tourTarget(confirmTour))}
					>
						<span className="truncate">{confirmLabel}</span>
					</Button>
				</div>
			}
		>
			{children}
		</Dialog>
	);
}

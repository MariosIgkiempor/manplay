import { Menu, MenuContent, type MenuProps, MenuSubContent } from "@ui-sdk/react/menu";
import { PopoverContent } from "@ui-sdk/react/popover";
import {
	type ComponentProps,
	createContext,
	type KeyboardEvent,
	type ReactNode,
	useContext,
	useLayoutEffect,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { FrameFooterSlot, FrameHeading } from "#/components/form-frame.tsx";
import { FrameFooterContext } from "#/context/frame-footer.ts";
import { useModalKeys } from "#/lib/keys.ts";
import { LIST_EDGE } from "#/lib/list-edge-motion.ts";
import { FLOATING_FRAME, WELL } from "#/lib/page-layout.ts";
import { useFrameGlide } from "#/lib/use-frame-glide.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

/**
 * Where every popup renders: on the body, outside the trigger's own markup, so a popup takes no
 * text styles from where its trigger sits and never lands inside a table row or a button.
 */
export function popupContainer(): HTMLElement | null {
	return typeof document === "undefined" ? null : document.body;
}

/**
 * Covers the page while a menu is open, so nothing behind the menu shows a hover state or takes a
 * press: a press on the cover only closes the menu. The button that opened the menu stays
 * uncovered, so it keeps its hover look and a second press on it closes the menu.
 */
function MenuCover({ trigger }: { trigger: Element | null }) {
	const [clip, setClip] = useState<string | undefined>(undefined);
	useLayoutEffect(() => {
		if (!trigger) {
			return;
		}
		const box = trigger.getBoundingClientRect();
		const corners = [
			[box.left, box.top],
			[box.right, box.top],
			[box.right, box.bottom],
			[box.left, box.bottom],
			[box.left, box.top],
		]
			.map(([x, y]) => `${x}px ${y}px`)
			.join(", ");
		setClip(`polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${corners})`);
	}, [trigger]);
	return (
		<div
			role="presentation"
			className="fixed inset-0 z-50"
			style={clip === undefined ? undefined : { clipPath: clip }}
		/>
	);
}

/** Whether a right-click menu stands by the thing it is for, not at a pointer or a finger. */
const StandsByItsTarget = createContext(false);

/** A right-click menu asked for from the keyboard, or by a button that stands in for a right-click. */
const asksForTarget = (event: Event | undefined) =>
	event instanceof MouseEvent &&
	event.type === "contextmenu" &&
	event.button !== 2 &&
	!event.ctrlKey &&
	!(event instanceof PointerEvent && ["touch", "pen"].includes(event.pointerType));

/**
 * A menu opened from a button or a right-click. Modal by default: while it is open the page
 * behind it shows no hover states, and a press outside only closes it.
 */
export function MenuRoot({
	modal = true,
	open,
	onOpenChange,
	...props
}: Omit<MenuProps, "modal"> & { modal?: boolean }) {
	const [opened, setOpened] = useState(false);
	const [trigger, setTrigger] = useState<Element | null>(null);
	const [byTarget, setByTarget] = useState(false);
	const shown = open ?? opened;
	const body = popupContainer();
	return (
		<StandsByItsTarget.Provider value={byTarget}>
			<Menu
				// UI SDK's fully modal menu leaves usable every part of the page that holds a live
				// region, and makes the cover inert too, so the cover does that job instead.
				modal={modal ? "pointer" : false}
				{...(open === undefined ? {} : { open })}
				onOpenChange={(next, details) => {
					onOpenChange?.(next, details);
					if (details.canceled) {
						return;
					}
					setOpened(next);
					if (next) {
						const target = details.event?.target;
						setByTarget(asksForTarget(details.event));
						// A menu button announces its menu; a right-click area does not, and stays covered.
						setTrigger(target instanceof Element ? target.closest('[aria-haspopup="menu"]') : null);
					}
				}}
				{...props}
			/>
			{modal && shown && body && createPortal(<MenuCover trigger={trigger} />, body)}
		</StandsByItsTarget.Provider>
	);
}

/** Keys a list popup moves through or closes with; anything else may still reach the page. */
const LIST_KEYS = new Set([
	"ArrowUp",
	"ArrowDown",
	"ArrowLeft",
	"ArrowRight",
	"Home",
	"End",
	"Escape",
]);

/**
 * Keeps a list popup's own keys (arrows, Home, End, Escape and typed letters, which jump to an
 * item) from reaching the page behind it, so the page's shortcuts do not act on them as well.
 */
export function keepListKeys(event: KeyboardEvent) {
	const typed = event.key.length === 1 && event.key !== " ";
	const chord = event.metaKey || event.ctrlKey || event.altKey;
	if (LIST_KEYS.has(event.key) || (typed && !chord)) {
		event.stopPropagation();
	}
}

/**
 * Mounted inside an open popup (or any question or picker): the page's keys wait while it is open,
 * and focus goes back to what had it once it closes (`useModalKeys`).
 */
export function ModalKeys({
	name,
	onKey,
}: {
	name: string;
	onKey?: (e: globalThis.KeyboardEvent) => boolean;
}) {
	useModalKeys(name, onKey);
	return null;
}

/** A popup's content (or its function of the popup's state) with `ModalKeys` mounted beside it. */
function withModalKeys<State>(
	children: ReactNode | ((state: State) => ReactNode),
	name: string,
): ReactNode | ((state: State) => ReactNode) {
	const keys = <ModalKeys name={name} />;
	if (typeof children === "function") {
		return (state: State) => (
			<>
				{children(state)}
				{keys}
			</>
		);
	}
	return (
		<>
			{children}
			{keys}
		</>
	);
}

/** A menu's list of items, drawn on the body. */
export function MenuPopup({ onKeyDown, children, ...props }: ComponentProps<typeof MenuContent>) {
	return (
		<MenuContent
			container={popupContainer()}
			onKeyDown={(event) => {
				onKeyDown?.(event);
				keepListKeys(event);
			}}
			{...props}
		>
			{withModalKeys(children, "menu")}
		</MenuContent>
	);
}

/**
 * A right-click menu's list of items, drawn on the body. It opens just right of the pointer, its
 * first item level with it, or as far up from there as it takes to show whole: a menu below the
 * pointer would be cut to the room there. Asked for without one, it opens under what it is for.
 */
export function ContextMenuPopup(props: ComponentProps<typeof MenuContent>) {
	const place = useContext(StandsByItsTarget)
		? ({ side: "bottom", sideOffset: -5, alignOffset: 2 } as const)
		: ({ side: "right", sideOffset: 2, alignOffset: -5 } as const);
	return <MenuPopup align="start" {...place} {...props} />;
}

/**
 * A submenu's list of items: beside its row, or below it where the window has no room beside.
 */
export function SubmenuPopup(props: ComponentProps<typeof MenuSubContent>) {
	const narrow = usePhoneLayout();
	const place = narrow
		? ({ side: "bottom", align: "end", sideOffset: 2 } as const)
		: ({ align: "start", sideOffset: 4 } as const);
	return <MenuSubContent alignOffset={0} {...place} {...props} />;
}

/** A popover's panel, drawn on the body. Escape closes it and goes no further. */
export function PopoverPopup({
	onKeyDown,
	children,
	...props
}: ComponentProps<typeof PopoverContent>) {
	return (
		<PopoverContent
			container={popupContainer()}
			onKeyDown={(event) => {
				onKeyDown?.(event);
				if (event.key === "Escape") {
					event.stopPropagation();
				}
			}}
			{...props}
		>
			{withModalKeys(children, "popover")}
		</PopoverContent>
	);
}

/**
 * A popover that grows out of the control that opened it: it lies over the control, one corner
 * on the control's own, and scales up from there, so the control seems to become the card. It
 * floats above the page and moves nothing around it. Every one looks like a section of a page:
 * a frame, with `title` on its lip when given, round a well that holds the content, and a
 * `FormFooter` from the content on the frame below the well. `className` sizes and pads the well.
 * `overlap` is the control's height.
 */
export function GrowPopup({
	overlap = 32,
	title,
	className,
	children,
	...props
}: Omit<ComponentProps<typeof PopoverContent>, "children" | "title"> & {
	overlap?: number;
	title?: string;
	children: ReactNode;
}) {
	const [footer, setFooter] = useState<HTMLElement | null>(null);
	const glideFrame = useFrameGlide();
	return (
		<PopoverPopup
			ref={glideFrame}
			{...LIST_EDGE}
			sideOffset={-overlap}
			collisionPadding={12}
			aria-label={title}
			className={cn("grows-from-trigger", FLOATING_FRAME)}
			{...props}
		>
			{title !== undefined && <FrameHeading title={title} />}
			<div {...LIST_EDGE} className={cn(WELL, "max-w-[calc(100vw-2rem)]", className)}>
				<FrameFooterContext.Provider value={footer}>{children}</FrameFooterContext.Provider>
			</div>
			<FrameFooterSlot onSlot={setFooter} />
		</PopoverPopup>
	);
}

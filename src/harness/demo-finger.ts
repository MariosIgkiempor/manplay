/**
 * The website shows its iPhone to people with a mouse. The app asks how it is pointed at, in its
 * styles and its code, and would answer them as a narrow computer window: a click would only
 * choose a song, and no hold would open its menu. So in the demo's iPhone the mouse is a finger.
 */

const ALWAYS = "(min-width: 0px)";
const NEVER = "(max-width: 0px)";

/** What a touch screen answers to each question about the pointer. */
const TOUCH_SCREEN: readonly (readonly [question: RegExp, answer: string])[] = [
	[/\(pointer:\s*coarse\)/g, ALWAYS],
	[/\(pointer:\s*fine\)/g, NEVER],
	[/\(hover:\s*hover\)/g, NEVER],
];

/** `query`, a media query, as a touch screen answers it. */
export const onTouchScreen = (query: string): string =>
	TOUCH_SCREEN.reduce((asked, [question, answer]) => asked.replace(question, answer), query);

function restyle(rules: CSSRuleList) {
	for (const rule of rules) {
		if (rule instanceof CSSMediaRule) {
			const { media } = rule;
			const query = onTouchScreen(media.mediaText);
			if (query !== media.mediaText) {
				media.mediaText = query;
			}
		}
		if ("cssRules" in rule) {
			restyle(rule.cssRules as CSSRuleList);
		}
	}
}

type Pixels = number;

/** How far a finger may slip and still tap. */
const TAP_SLIP: Pixels = 10;

/** The touch events of a finger, made from the mouse's button: what swipes and sheets listen to. */
function touchWithMouse() {
	let finger: { on: EventTarget; x: Pixels; y: Pixels; moved: boolean } | null = null;
	const touch = (type: string, { clientX, clientY }: PointerEvent, down: boolean) => {
		if (finger === null) {
			return;
		}
		const at = { identifier: 1, target: finger.on, clientX, clientY };
		const event = new Event(type, { bubbles: true, cancelable: true, composed: true });
		const touches = down ? [at] : [];
		finger.on.dispatchEvent(
			Object.assign(event, { touches, targetTouches: touches, changedTouches: [at] }),
		);
	};
	const lifted = (type: "touchend" | "touchcancel") => (event: PointerEvent) => {
		touch(type, event, false);
		if (finger?.moved) {
			// A finger that moved does not tap; the mouse's click would come right after this.
			const drop = (click: Event) => click.stopImmediatePropagation();
			window.addEventListener("click", drop, { capture: true });
			setTimeout(() => window.removeEventListener("click", drop, { capture: true }));
		}
		finger = null;
	};
	const capture = { capture: true };
	window.addEventListener(
		"pointerdown",
		(event) => {
			if (event.button === 0 && event.target !== null) {
				finger = { on: event.target, x: event.clientX, y: event.clientY, moved: false };
				touch("touchstart", event, true);
			}
		},
		capture,
	);
	window.addEventListener(
		"pointermove",
		(event) => {
			if (finger !== null) {
				const slipped = Math.hypot(event.clientX - finger.x, event.clientY - finger.y);
				finger.moved ||= slipped > TAP_SLIP;
				touch("touchmove", event, true);
			}
		},
		capture,
	);
	window.addEventListener("pointerup", lifted("touchend"), capture);
	window.addEventListener("pointercancel", lifted("touchcancel"), capture);
}

/** Makes this window's mouse a finger, before the app starts; nothing on a touch screen. */
export function pointWithFinger() {
	const askBrowser = window.matchMedia.bind(window);
	if (askBrowser("(pointer: coarse)").matches) {
		return;
	}
	window.matchMedia = (query) => askBrowser(onTouchScreen(query));
	for (const sheet of document.styleSheets) {
		restyle(sheet.cssRules);
	}
	Object.defineProperty(PointerEvent.prototype, "pointerType", {
		configurable: true,
		get: () => "touch",
	});
	touchWithMouse();
}

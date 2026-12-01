import { popMotion, reducedMotion, TRAVEL_MOTION } from "#/lib/motion.ts";

/**
 * How a row shows that something dropped on it arrived: it gives a little under the landing and
 * springs back, and what was added ("+3") rises from its end and fades.
 */

type Milliseconds = number;

/** How long the "+3" stays before it has faded away. */
const RISE_MS: Milliseconds = 900;

/** The row takes the drop: pressed in a touch, then back on the pop spring. */
export function popLanded(row: Element) {
	if (reducedMotion() || !row.isConnected) {
		return;
	}
	row.animate([{ scale: "0.96" }, { scale: "1" }], popMotion());
}

/** `text` rises from the right end of `row` and fades: how many songs it gained. */
export function riseFrom(row: Element, text: string) {
	if (!row.isConnected) {
		return;
	}
	const rect = row.getBoundingClientRect();
	const chip = document.createElement("span");
	chip.textContent = text;
	chip.setAttribute("aria-hidden", "true");
	chip.className =
		"pointer-events-none fixed z-[200] rounded-full bg-primary px-1.5 font-semibold text-[11px] text-primary-foreground tabular-nums shadow-sm";
	Object.assign(chip.style, {
		top: `${rect.top + rect.height / 2 - 9}px`,
		left: `${rect.right - 12}px`,
		translate: "-100% 0",
		lineHeight: "18px",
	});
	document.body.append(chip);
	if (reducedMotion()) {
		setTimeout(() => chip.remove(), RISE_MS);
		return;
	}
	const rise = chip.animate(
		[
			{ opacity: 0, translate: "-100% 4px", scale: "0.8" },
			{ opacity: 1, translate: "-100% -6px", scale: "1", offset: 0.25 },
			{ opacity: 1, translate: "-100% -10px", scale: "1", offset: 0.7 },
			{ opacity: 0, translate: "-100% -18px", scale: "1" },
		],
		{ easing: TRAVEL_MOTION.easing, duration: RISE_MS },
	);
	rise.onfinish = () => chip.remove();
}

/** A row lifted off its list as a copy, where it was, to fly elsewhere once that is known. */
export interface LiftedCopy {
	/** The row lifted, hidden while its copy stands in for it. */
	row: HTMLElement;
	copy: HTMLElement;
	box: DOMRect;
}

/**
 * Copies of `rows` drawn over them where they are, the rows themselves hidden: when the list
 * drops the rows, the copies are what is seen, and `flyInto` takes them where they went.
 */
export function liftCopies(rows: readonly HTMLElement[]): LiftedCopy[] {
	return rows.map((row) => {
		const box = row.getBoundingClientRect();
		const copy = row.cloneNode(true);
		const element = copy instanceof HTMLElement ? copy : document.createElement("div");
		for (const node of [element, ...element.querySelectorAll("[id]")]) {
			node.removeAttribute("id");
		}
		Object.assign(element.style, {
			position: "fixed",
			left: `${box.left}px`,
			top: `${box.top}px`,
			width: `${box.width}px`,
			height: `${box.height}px`,
			margin: "0",
			pointerEvents: "none",
			zIndex: "150",
		});
		element.setAttribute("aria-hidden", "true");
		document.body.append(element);
		row.style.visibility = "hidden";
		return { row, copy: element, box };
	});
}

/**
 * Flies `lifted` into the middle of `into`, shrinking and fading as they reach it; `landed` runs
 * as the first arrives. With `into` gone, the copies just fade where they are.
 */
export function flyInto(lifted: readonly LiftedCopy[], into: Element | null, landed?: () => void) {
	const end = into?.getBoundingClientRect();
	if (lifted.length === 0) {
		landed?.();
		return;
	}
	lifted.forEach(({ row, copy, box }, index) => {
		const done = () => {
			copy.remove();
			// Still in the list after all (it was not removed): it shows again.
			row.style.visibility = "";
			if (index === 0) {
				landed?.();
			}
		};
		if (reducedMotion() || end === undefined) {
			const fade = copy.animate([{ opacity: 1 }, { opacity: 0 }], {
				duration: reducedMotion() ? 0 : TRAVEL_MOTION.duration,
			});
			fade.onfinish = done;
			return;
		}
		const by = `${end.left + end.width / 2 - (box.left + box.width / 2)}px ${end.top + end.height / 2 - (box.top + box.height / 2)}px`;
		const flight = copy.animate(
			[
				{ translate: "0 0", scale: "1", opacity: 1 },
				{ translate: by, scale: "0.6", opacity: 0 },
			],
			{ ...TRAVEL_MOTION, fill: "forwards" },
		);
		flight.onfinish = done;
	});
}

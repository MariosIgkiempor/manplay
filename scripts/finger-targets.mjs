// Finds what a finger cannot hit reliably on the phone: anything to press whose area is under 44
// CSS pixels either way. `tour` on the harness's iPhone fails on what this finds.

/** The least a finger hits reliably, in CSS pixels (Apple's guidelines). */
export const FINGER = 44;

/**
 * What may stay smaller, and why. `target` is a CSS selector matched against the control.
 * @type {readonly { target: string, why: string }[]}
 */
export const ALLOWED_SMALL_TARGETS = [
	{
		target: "[data-in-words] button",
		why: "Song names in the lines of a history entry's text, which wrap: a line is as tall as they get. The song's page opens from its rows everywhere else.",
	},
];

/**
 * Every pressable thing on the page that a finger could miss, found by asking the browser what lies
 * under points spreading from the middle of it: so an invisible reach (`touch-target`), a label and a
 * neighbour lying over it all count as they do under a finger. Runs in the page.
 *
 * Left out: what lies wholly under something drawn (a sheet, a swipe's row at rest) and links
 * inside a sentence, which are as tall as its lines.
 */
export function findSmallTargets({ finger, allowed }) {
	const PRESSABLE = [
		"button",
		"a[href]",
		"input:not([type=hidden])",
		"select",
		"textarea",
		"summary",
		"label",
		...["button", "link", "tab", "option", "switch", "slider", "checkbox", "radio", "treeitem"].map(
			(role) => `[role=${role}]`,
		),
		"[role^=menuitem]",
	].join();
	const STEP = 0.5;
	/** Joined controls share a border and round their corners: this far in, a point is one's own. */
	const EDGE = 2;
	const WORDS_OF_A_SENTENCE = 3;

	/** What a press on `node` works: the closest pressable thing, or the field its label is for. */
	const pressedBy = (node) => {
		const found = node?.closest(PRESSABLE) ?? null;
		return found instanceof HTMLLabelElement ? (found.control ?? null) : found;
	};
	const pressedAt = (x, y) => pressedBy(document.elementFromPoint(x, y));

	/** What is drawn of a target: itself, line by line where it wraps, and its labels. */
	const drawnBoxes = (target) =>
		[target, ...(target.labels ?? [])].flatMap((node) => [...node.getClientRects()]);

	/** How far the target's area runs from x,y one way, as far as it matters. */
	const reach = (target, x, y, dx, dy) => {
		let far = 0;
		while (
			far < finger &&
			pressedAt(x + dx * (far + STEP / 2), y + dy * (far + STEP / 2)) === target
		) {
			far += STEP;
		}
		return far;
	};

	const areaRound = (target, x, y) => ({
		width: reach(target, x, y, 1, 0) + reach(target, x, y, -1, 0),
		height: reach(target, x, y, 0, 1) + reach(target, x, y, 0, -1),
	});

	/**
	 * The area at its best, and the box it is round: a row's middle may be another button's, and a
	 * label beside a switch is smaller than the switch. Null when all is covered.
	 */
	const pressArea = (target) => {
		const least = ({ width, height }) => Math.min(width, height);
		return (
			drawnBoxes(target)
				.flatMap((box) =>
					[0.5, 0.25, 0.75, 0.1, 0.9]
						.map((share) => [box.left + box.width * share, box.top + box.height / 2])
						.filter(([x, y]) => pressedAt(x, y) === target)
						.map(([x, y]) => ({ box, ...areaRound(target, x, y) })),
				)
				.sort((a, b) => least(b) - least(a))[0] ?? null
		);
	};

	const inside = (box, x, y) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;

	/** Whether `target` lies right below `taker`, with no sheet or its backdrop between them. */
	const isNextBelow = (taker, target, x, y) => {
		const next = document
			.elementsFromPoint(x, y)
			.find((node) => !(node.contains(taker) || taker.contains(node)));
		return pressedBy(next) === target;
	};

	/** Whether `taker`, found at a point of the box drawn for `target`, is there only by its reach. */
	const isReachingOver = (taker, target, box, x, y) =>
		taker !== target &&
		!taker.contains(target) &&
		!target.contains(taker) &&
		!drawnBoxes(taker).some(
			(drawn) =>
				inside(drawn, x, y) ||
				// It sits on the target, as a row's button does.
				inside(box, drawn.left + drawn.width / 2, drawn.top + drawn.height / 2),
		) &&
		isNextBelow(taker, target, x, y);

	/** A neighbour whose invisible reach takes presses on what is drawn of this one. */
	const takenBy = (target, box) =>
		[0, 0.25, 0.5, 0.75, 1]
			.flatMap((across) => [0, 0.5, 1].map((down) => [across, down]))
			.map(([across, down]) => {
				const x = box.left + EDGE + (box.width - 2 * EDGE) * across;
				const y = box.top + EDGE + (box.height - 2 * EDGE) * down;
				const taker = pressedAt(x, y);
				return taker && isReachingOver(taker, target, box, x, y) ? taker : null;
			})
			.find((taker) => taker !== null);

	/** Where nothing covers it: the middle of the page, and of the strip it scrolls sideways in. */
	const bringToMiddle = (target) => {
		target.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
		let strip = target.parentElement;
		while (strip && !["auto", "scroll"].includes(getComputedStyle(strip).overflowX)) {
			strip = strip.parentElement;
		}
		if (strip) {
			const [middle, own] = [strip, target].map((node) => {
				const { left, width } = node.getBoundingClientRect();
				return left + width / 2;
			});
			strip.scrollBy({ left: own - middle, behavior: "instant" });
		}
	};

	const isInASentence = (target) => {
		if (!getComputedStyle(target).display.startsWith("inline")) {
			return false;
		}
		const sentence = target.parentElement.cloneNode(true);
		for (const pressable of sentence.querySelectorAll(PRESSABLE)) {
			pressable.remove();
		}
		const words = sentence.textContent.match(/\p{L}{2,}/gu) ?? [];
		return words.length >= WORDS_OF_A_SENTENCE;
	};

	const nameOf = (target) =>
		(
			target.getAttribute("aria-label") ||
			target.labels?.[0]?.textContent ||
			target.textContent ||
			target.placeholder ||
			""
		)
			.replaceAll(/\s+/g, " ")
			.trim()
			.slice(0, 50);
	const describe = (target) =>
		`${target.getAttribute("role") ?? (target.type || target.localName)} "${nameOf(target)}"`;

	const canBePressed = (target) =>
		!(
			target instanceof HTMLLabelElement ||
			target.closest("[inert]") ||
			target.matches(":disabled")
		) && target.checkVisibility({ checkVisibilityCSS: true });

	const upTo = (size) => (size >= finger ? `${finger}+` : String(Math.round(size)));

	/** What is wrong with the target for a finger, or null. */
	const faultOf = (target) => {
		bringToMiddle(target);
		const area = pressArea(target);
		const taker = takenBy(target, area?.box ?? target.getBoundingClientRect());
		const isSmall = area !== null && Math.min(area.width, area.height) < finger - STEP;
		if (!(isSmall || taker) || isInASentence(target)) {
			return null;
		}
		const size = isSmall ? `${upTo(area.width)}x${upTo(area.height)}` : "";
		const taken = taker ? `partly under the reach of ${describe(taker)}` : "";
		return { size, wrong: [size, taken].filter(Boolean).join(", ") };
	};

	const found = new Map();
	for (const target of document.querySelectorAll(PRESSABLE)) {
		const isLeftOut = !canBePressed(target) || allowed.some((one) => target.matches(one));
		const fault = isLeftOut ? null : faultOf(target);
		if (fault) {
			// Rows of a list are one finding, not one each.
			const kind = [target.localName, target.className, fault.size].join();
			const { what = describe(target), wrong = fault.wrong, count = 0 } = found.get(kind) ?? {};
			found.set(kind, { what, wrong, count: count + 1 });
		}
	}
	return [...found.values()];
}

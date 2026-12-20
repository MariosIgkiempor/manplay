import { reducedMotion, TRAVEL_MOTION } from "#/lib/motion.ts";
import type { Picture } from "#/lib/screen-picture.ts";

type Pixels = number;

/** How far a screen is pulled from the left edge for letting go to go back. */
export const PULL_BACK: Pixels = 100;
/** How far out of the way the screen on top is: 0 covers the one under it, 1 is out of sight. */
type Share = number;

/** The screen under moves this share of the width while the one over it moves all of it. */
const UNDER_LAG = 0.3;
const UNDER_DIM = 0.2;
/**
 * Longest a screen pulled away stays out of sight for what is under it to become the page, as
 * going back may end in nothing (unsaved changes asked about first, and kept).
 */
const WAIT_MS = 1000;

/** On the dark sheet every screen has over it, clear until the screen is under another. */
export const SHADE_ATTRIBUTE = "data-screen-shade";

interface Pose {
	over: string;
	under: string;
	shade: number;
}

/** Where two screens stand, with the one on top `share` of the way out to the right. */
export function poseAt(share: Share): Pose {
	return {
		over: `${share * 100}% 0`,
		under: `${(share - 1) * UNDER_LAG * 100}% 0`,
		shade: (1 - share) * UNDER_DIM,
	};
}

/** The share a finger that has pulled a screen `by` pixels leaves it at. */
export const shareOf = (by: Pixels, width: Pixels): Share =>
	width > 0 ? Math.min(1, Math.max(0, by / width)) : 0;

/** Something to draw on the stage: a live part of the page, or a picture put there for a while. */
type Shown = HTMLElement | Picture;

/** Two screens, one over the other, until the one on top covers the other or is gone. */
interface Pair {
	over: HTMLElement;
	under: HTMLElement | null;
	shade: HTMLElement | null;
	/** Taken off the stage once the pair is done. */
	pictures: readonly HTMLElement[];
	animations: Animation[];
	share: Share;
	/** The finger took the top one away, and what is under it is not the page yet. */
	away: boolean;
}

const isPicture = (shown: Shown): shown is Picture => !(shown instanceof HTMLElement);

/**
 * Moves screens past each other as an iPhone does: deeper comes in from the right over the screen
 * before it, which shifts a little left and dims; back is the reverse, by itself or following a
 * finger. Only one pair moves at a time, and `settle` ends it wherever it is, so a quick second
 * step always starts from screens in their places. Pictures take no presses; the live screen does
 * from the first moment.
 */
export class PushStage {
	#pair: Pair | null = null;
	#giveUp: ReturnType<typeof setTimeout> | undefined;
	readonly #stage: () => HTMLElement | null;

	constructor(stage: () => HTMLElement | null) {
		this.#stage = stage;
	}

	/** Puts every screen in its place at once. Says whether the top one had been pulled away. */
	settle(): boolean {
		const pair = this.#pair;
		if (!pair) {
			return false;
		}
		this.#pair = null;
		clearTimeout(this.#giveUp);
		for (const animation of pair.animations) {
			animation.cancel();
		}
		for (const el of [pair.over, pair.under]) {
			el?.style.removeProperty("translate");
			el?.style.removeProperty("z-index");
			el?.style.removeProperty("will-change");
		}
		pair.shade?.style.removeProperty("opacity");
		for (const picture of pair.pictures) {
			picture.remove();
		}
		return pair.away;
	}

	/** `over` comes in from the right over `under`. */
	push(over: HTMLElement, under: Shown | null) {
		if (!reducedMotion()) {
			this.#pose(this.#begin(over, under), 1);
			this.#slide(0);
		}
	}

	/** `over`, the screen just left, goes out to the right and shows `under`. */
	pop(over: Picture, under: HTMLElement) {
		if (!reducedMotion()) {
			this.#pose(this.#begin(over, under), 0);
			this.#slide(1);
		}
	}

	/** A finger takes hold of `over` to pull it off `under`. */
	grab(over: HTMLElement, under: Shown | null) {
		this.#pose(this.#begin(over, under), 0);
	}

	pullTo(by: Pixels) {
		const pair = this.#pair;
		if (pair) {
			this.#pose(pair, shareOf(by, pair.over.offsetWidth));
		}
	}

	/** Let go too early: it slides back over the other. */
	putBack() {
		this.#slide(0);
	}

	/** Let go far enough: it slides off, then `go` makes what is under it the page. */
	takeAway(go: () => void) {
		this.#slide(1, (pair) => {
			pair.away = true;
			this.#giveUp = setTimeout(() => this.putBack(), WAIT_MS);
			go();
		});
	}

	#begin(over: Shown, under: Shown | null): Pair {
		this.settle();
		const pictures = [over, under].filter((shown) => shown !== null).filter(isPicture);
		for (const picture of pictures) {
			this.#stage()?.append(picture.element);
			picture.scroll();
		}
		const elementOf = (shown: Shown) => (isPicture(shown) ? shown.element : shown);
		const pair: Pair = {
			over: elementOf(over),
			under: under && elementOf(under),
			shade: null,
			pictures: pictures.map((picture) => picture.element),
			animations: [],
			share: 0,
			away: false,
		};
		pair.shade = pair.under?.querySelector<HTMLElement>(`:scope > [${SHADE_ATTRIBUTE}]`) ?? null;
		// Over whatever else is on the stage, whichever of the two is the live one.
		pair.over.style.zIndex = "30";
		pair.over.style.willChange = "translate";
		if (pair.under) {
			pair.under.style.zIndex = "20";
			pair.under.style.willChange = "translate";
		}
		this.#pair = pair;
		return pair;
	}

	#pose(pair: Pair, share: Share) {
		const pose = poseAt(share);
		pair.share = share;
		pair.over.style.translate = pose.over;
		if (pair.under) {
			pair.under.style.translate = pose.under;
		}
		if (pair.shade) {
			pair.shade.style.opacity = String(pose.shade);
		}
	}

	/** Slides the pair on to `to` from where it stands, then calls `then`, or settles it. */
	#slide(to: Share, then: (pair: Pair) => void = () => this.settle()) {
		const pair = this.#pair;
		if (!pair) {
			return;
		}
		clearTimeout(this.#giveUp);
		const from = poseAt(pair.share);
		const until = poseAt(to);
		pair.away = false;
		this.#pose(pair, to);
		if (reducedMotion()) {
			then(pair);
			return;
		}
		const run = (el: HTMLElement | null, frames: Keyframe[]) => {
			const animation = el?.animate(frames, TRAVEL_MOTION);
			if (animation) {
				pair.animations.push(animation);
			}
		};
		run(pair.over, [{ translate: from.over }, { translate: until.over }]);
		run(pair.under, [{ translate: from.under }, { translate: until.under }]);
		run(pair.shade, [{ opacity: from.shade }, { opacity: until.shade }]);
		Promise.all(pair.animations.map((animation) => animation.finished)).then(
			() => this.#pair === pair && then(pair),
			() => undefined,
		);
	}
}

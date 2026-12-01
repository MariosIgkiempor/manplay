import { useCallback, useRef, useState } from "react";
import { claimLeaving, currentActionOrigin } from "#/lib/action-anchor.ts";
import { listItemOf, startLeaving } from "#/lib/list-motion.ts";
import { LEAVE_MOTION, reducedMotion, shakeMotion } from "#/lib/motion.ts";

/**
 * An action that takes time, and what the thing it acts on shows while it runs: a delete, and
 * later a save, a sync start or an export. It starts `idle`; started, it is `pending` until it is
 * `done` or `failed`; a failed one goes back to `idle` when retried (started again) or dismissed
 * (`reset`). The row or button acted on shows each state:
 *
 * - pending: dims and pulses, and takes no presses, but only once the action has run longer than
 *   `PENDING_SHOW_MS`, so a quick one does not flash;
 * - done: a removal's rows leave the list at once (`startLeaving`), before the list is read again;
 * - failed: a short sideways shake on `SHAKE_SPRING`, and back to how it was.
 *
 * {@link nextActionState} is the whole state machine; {@link useActionState} runs an action
 * through it and plays the motion.
 */

type Milliseconds = number;

export type ActionState<Failure = unknown> =
	| { phase: "idle" }
	| {
			phase: "pending";
			/** It has run long enough to show that it is working. */
			shown: boolean;
	  }
	| { phase: "done" }
	| { phase: "failed"; error: Failure };

export type ActionPhase = ActionState["phase"];

export type ActionEvent<Failure = unknown> =
	| { type: "start" }
	/** `PENDING_SHOW_MS` went by with the action still running. */
	| { type: "show-pending" }
	| { type: "succeed" }
	| { type: "fail"; error: Failure }
	/** The failure (or what was done) is dismissed. */
	| { type: "reset" };

export const IDLE: ActionState<never> = { phase: "idle" };

/** A pending action shows that it is working only after this long, so a quick one does not flash. */
export const PENDING_SHOW_MS: Milliseconds = 150;

/**
 * The state after `event`. An event that does not fit the state (a second start while pending, a
 * result for an action not running) leaves it as it is, and the very same object is returned.
 */
export function nextActionState<Failure>(
	state: ActionState<Failure>,
	event: ActionEvent<Failure>,
): ActionState<Failure> {
	switch (event.type) {
		case "start":
			return state.phase === "pending" ? state : { phase: "pending", shown: false };
		case "show-pending":
			return state.phase === "pending" && !state.shown ? { phase: "pending", shown: true } : state;
		case "succeed":
		case "fail":
			return state.phase === "pending" ? ended(event) : state;
		case "reset":
			return state.phase === "done" || state.phase === "failed" ? IDLE : state;
	}
}

/** Where a running action goes when it ends. */
function ended<Failure>(
	event: Extract<ActionEvent<Failure>, { type: "succeed" | "fail" }>,
): ActionState<Failure> {
	return event.type === "succeed" ? { phase: "done" } : { phase: "failed", error: event.error };
}

/** How dim a working row or button gets, and how far down each pulse takes it from there. */
const WORKING_OPACITY = 0.6;
const PULSE_OPACITY = 0.4;
/** One way of a working pulse; it breathes back and forth until the action ends. */
const PULSE_MS: Milliseconds = 700;

/** Shows that `elements` are working, and takes no presses on them. Returns what undoes it. */
function showWorking(elements: readonly HTMLElement[]): () => void {
	const undo = elements.map((element) => {
		const wasInert = element.inert;
		element.inert = true;
		element.setAttribute("aria-busy", "true");
		const still = reducedMotion();
		const dim = element.animate([{ opacity: 1 }, { opacity: WORKING_OPACITY }], {
			...LEAVE_MOTION,
			duration: still ? 0 : LEAVE_MOTION.duration,
			fill: "forwards",
		});
		const pulse = still
			? null
			: element.animate([{ opacity: WORKING_OPACITY }, { opacity: PULSE_OPACITY }], {
					duration: PULSE_MS,
					delay: LEAVE_MOTION.duration,
					direction: "alternate",
					iterations: Number.POSITIVE_INFINITY,
					easing: "ease-in-out",
				});
		return () => {
			element.inert = wasInert;
			element.removeAttribute("aria-busy");
			const from = getComputedStyle(element).opacity;
			dim.cancel();
			pulse?.cancel();
			if (!still && element.isConnected) {
				element.animate([{ opacity: from }, { opacity: 1 }], LEAVE_MOTION);
			}
		};
	});
	return () => {
		for (const step of undo) {
			step();
		}
	};
}

/** Shakes `elements` sideways and lets them settle back where they are. */
function shake(elements: readonly HTMLElement[]) {
	if (reducedMotion()) {
		return;
	}
	const { offsets, duration } = shakeMotion();
	const frames = offsets.map((x) => ({ transform: `translateX(${x}px)` }));
	for (const element of elements) {
		if (element.isConnected) {
			element.animate(frames, { duration, easing: "linear" });
		}
	}
}

/**
 * What an action starting now acts on: the rows or button a destructive answer just confirmed
 * removing, else the control just pressed. Each is taken as the list row it is in, if any.
 */
function actedOn(): HTMLElement[] {
	const claimed = claimLeaving();
	const pressed = currentActionOrigin()?.element;
	const targets = claimed.length > 0 ? claimed : pressed?.isConnected ? [pressed] : [];
	const rows = targets.map((target) => listItemOf(target) ?? target);
	return [...new Set(rows)].filter((row): row is HTMLElement => row instanceof HTMLElement);
}

/** What an action starting now acts on: `on` when given, else what `actedOn` finds. */
function actingOn(on: readonly HTMLElement[] | undefined): HTMLElement[] {
	return on === undefined ? actedOn() : [...on];
}

export interface ActionOptions<Input, Output> {
	/**
	 * True (or true for this input) when the action removes what it acts on: once done, its rows
	 * leave the list at once.
	 */
	removes?: boolean | ((input: Input) => boolean);
	/** What follows the action once it is done (reading the list again, leaving its page). */
	onDone?: (output: Output, input: Input) => unknown;
	onFailed?: (error: unknown, input: Input) => void;
}

export interface Action<Input> {
	state: ActionState;
	/** Running: a second start is ignored until it ends. */
	pending: boolean;
	/** Why it failed, while it is failed. */
	error: unknown;
	/**
	 * Runs the action. `on` names what it acts on when that is not the control just pressed: a
	 * row something was dropped on.
	 */
	start: (input: Input, on?: readonly HTMLElement[]) => Promise<void>;
	/** Dismisses a failure. */
	reset: () => void;
}

/**
 * Runs `run` as an action with states and motion (see the top of this file). `run` should be the
 * action itself, the backend call; what follows it (a refetch) goes in `onDone`, so the rows leave
 * the moment the action is done and not once the list is read again. For a TanStack mutation,
 * pass its `mutateAsync` with the refetch moved out of its `onSuccess` or `onSettled`.
 */
export function useActionState<Input, Output>(
	run: (input: Input) => Promise<Output>,
	options: ActionOptions<Input, Output> = {},
): Action<Input> {
	const [state, setState] = useState<ActionState>(IDLE);
	const current = useRef<ActionState>(IDLE);
	const latest = useRef({ run, options });
	latest.current = { run, options };
	const send = useCallback((event: ActionEvent) => {
		const next = nextActionState(current.current, event);
		if (next !== current.current) {
			current.current = next;
			setState(next);
		}
		return next;
	}, []);

	const start = useCallback(
		async (input: Input, on?: readonly HTMLElement[]) => {
			const before = current.current;
			if (send({ type: "start" }) === before) {
				return;
			}
			const elements = actingOn(on);
			const working: { undo: (() => void) | null } = { undo: null };
			const showTimer = setTimeout(() => {
				send({ type: "show-pending" });
				working.undo = showWorking(elements);
			}, PENDING_SHOW_MS);
			const { run: action, options: now } = latest.current;
			let output: Output;
			try {
				output = await action(input);
			} catch (error) {
				clearTimeout(showTimer);
				working.undo?.();
				send({ type: "fail", error });
				shake(elements);
				latest.current.options.onFailed?.(error, input);
				return;
			}
			clearTimeout(showTimer);
			const removes = typeof now.removes === "function" ? now.removes(input) : now.removes;
			// Leaving first: the fading copy starts from how the row looks now, dimmed if working.
			// A row in no watched list goes when it is next drawn without it.
			for (const element of removes ? elements : []) {
				startLeaving(element);
			}
			working.undo?.();
			send({ type: "succeed" });
			await latest.current.options.onDone?.(output, input);
		},
		[send],
	);

	const reset = useCallback(() => {
		send({ type: "reset" });
	}, [send]);

	return {
		state,
		pending: state.phase === "pending",
		error: state.phase === "failed" ? state.error : null,
		start,
		reset,
	};
}

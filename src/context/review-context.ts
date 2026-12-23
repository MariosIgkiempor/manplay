import { createContext, useContext } from "react";
import type { IgnoreRule, Resolution, SyncAction } from "#/lib/api.ts";
import type { IncomingAction, ThereChoice, ThereFile } from "#/lib/sync-choices.ts";
import type { ThereLookup } from "#/lib/sync-review-model.ts";

/** What the sync review's rows read and change for one destination. */
export interface ReviewControls {
	/** The destination's short name. */
	destination: string;
	picked: (a: SyncAction) => boolean;
	choiceOf: (a: IncomingAction) => Resolution | undefined;
	/** Ticks or unticks one change; unticking a conflict forgets its choice. */
	toggle: (a: SyncAction) => void;
	/** Ticks or unticks every change given that can be ticked. */
	toggleAll: (actions: readonly SyncAction[], on: boolean) => void;
	resolve: (a: IncomingAction, next: Resolution) => void;
	/** Drops what was chosen for a merge or conflict, so it is asked again. */
	forget: (a: IncomingAction) => void;
	there: ThereLookup;
	chooseThere: (files: readonly ThereFile[], c: ThereChoice) => void;
	/** Leaves destination-only files out of this destination's reviews until unignored. */
	ignore: (rules: IgnoreRule[]) => void;
}

/** One destination's controls, given once by the review for every row under it. */
export const ReviewContext = createContext<ReviewControls | null>(null);

export function useReview(): ReviewControls {
	const controls = useContext(ReviewContext);
	if (controls === null) {
		throw new Error("A review row goes inside <ReviewContext>");
	}
	return controls;
}

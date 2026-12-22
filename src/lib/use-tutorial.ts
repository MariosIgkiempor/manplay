import { useDevice } from "#/lib/queries.ts";
import { type Tutorial, tutorialFor } from "#/lib/tutorials.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

/** This device's tutorial; null where there is none. */
export function useTutorial(): Tutorial | null {
	return tutorialFor(useDevice(), usePhoneLayout());
}

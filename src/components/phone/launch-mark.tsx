import { useEffect } from "react";
import { BrandMark } from "#/components/brand-mark.tsx";
import { phonePageShown } from "#/lib/api.ts";
import { usePhoneLayout, useTouch } from "#/lib/use-phone-layout.ts";

/**
 * What an app that is still opening shows. On a phone it is the launch screen over again, the mark
 * in the same place and size (`LaunchScreen.storyboard`), so opening reads as one still screen
 * however long the first reads take; once this goes the system's own launch screen goes too.
 * A computer's window opens in a blink, where a mark would only flash.
 */
export function Launching() {
	const phone = usePhoneLayout();
	const touch = useTouch();
	useEffect(() => {
		if (!touch) {
			return undefined;
		}
		return () => {
			// Waits for what replaces it to be painted.
			requestAnimationFrame(() =>
				requestAnimationFrame(() => phonePageShown().catch(() => undefined)),
			);
		};
	}, [touch]);
	if (!phone) {
		return null;
	}
	return (
		<output aria-label="Opening dubpl8" className="fixed inset-0 grid place-items-center">
			<BrandMark className="h-24" />
		</output>
	);
}

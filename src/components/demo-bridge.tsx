import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

/**
 * Connects a frame of the website's demo to the page around it (`harness/demo-bridge.ts`). Only
 * rendered in the `demo` build, and loaded apart, so the app itself does not carry it.
 */
export function DemoBridge() {
	const router = useRouter();
	const queryClient = useQueryClient();
	useEffect(() => {
		let stop: (() => void) | null = null;
		let gone = false;
		void import("#/harness/demo-bridge.ts").then(({ connectDemoBridge }) => {
			if (!gone) {
				stop = connectDemoBridge({ router, queryClient });
			}
		});
		return () => {
			gone = true;
			stop?.();
		};
	}, [router, queryClient]);
	return null;
}

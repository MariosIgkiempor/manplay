import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { RouteError } from "#/components/route-error.tsx";
import { inPhoneLayout } from "#/lib/use-phone-layout.ts";
import { routeTree } from "./routeTree.gen.ts";

export function getRouter() {
	// A phone moves its own screens and puts them back where they were (`phone-navigator.ts`).
	const phone = inPhoneLayout();
	const router = createTanStackRouter({
		routeTree,
		scrollRestoration: !phone,
		defaultPreload: "intent",
		defaultPreloadStaleTime: 0,
		defaultErrorComponent: RouteError,
		// Pages scroll past each other as the path changes (`page-transition.ts`); a change of
		// search only, such as a tab, does not move the page.
		defaultViewTransition: phone
			? false
			: { types: ({ pathChanged }) => (pathChanged ? ["page"] : false) },
	});

	return router;
}

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof getRouter>;
	}
	interface HistoryState {
		/** The screen on the phone's stacks this page is asked for as (`phone-navigator.ts`). */
		phoneScreen?: number;
	}
}

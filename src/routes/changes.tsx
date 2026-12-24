import { createFileRoute, redirect } from "@tanstack/react-router";

/** What other devices changed, which had a page of its own, for links and habits from then. */
export const Route = createFileRoute("/changes")({
	beforeLoad: () => {
		throw redirect({ to: "/history", search: { view: "changes" }, replace: true });
	},
});

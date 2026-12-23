import { createFileRoute } from "@tanstack/react-router";
import { AddRemotePage } from "#/components/add-remote-page.tsx";
import { remoteAddSearchSchema } from "#/lib/place-routes.ts";
import { useSwapMotion } from "#/lib/use-swap-motion.ts";

export const Route = createFileRoute("/remote/add")({
	validateSearch: (search) => remoteAddSearchSchema.parse(search),
	component: AddRemoteRoute,
});

function AddRemoteRoute() {
	const { intent, service } = Route.useSearch();
	const step = service ?? "pick";
	const easeIn = useSwapMotion(step, "folds-in");
	return <AddRemotePage key={step} easeIn={easeIn} intent={intent} service={service} />;
}

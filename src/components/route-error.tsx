import { Link, useRouter } from "@tanstack/react-router";
import { EmptyState, ErrorState } from "#/components/page.tsx";
import { Screen } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";

/**
 * A page that could not be shown, e.g. a link to a destination that no longer exists: what went
 * wrong in plain words and two ways on, inside the app's own frame instead of the router's bare
 * error text. The raw message stays one hover away for a bug report.
 */
export function RouteError({ error }: { error: unknown }) {
	const router = useRouter();
	const raw = error instanceof Error ? error.message : String(error);
	const home = (
		<Button size="sm" render={<Link to="/" />}>
			Back to Library
		</Button>
	);
	// A link the app cannot read fails its schema: say that, not the schema's own report.
	if (raw.trimStart().startsWith("[")) {
		return (
			<Screen>
				<EmptyState kind="gone" title="This page does not exist" action={home}>
					<span data-hint={raw}>The link points at something dubpl8 does not have.</span>
				</EmptyState>
			</Screen>
		);
	}
	return (
		<Screen>
			<ErrorState
				what="this page"
				error={raw}
				onRetry={() => void router.invalidate()}
				action={home}
			/>
		</Screen>
	);
}

import { createFileRoute } from "@tanstack/react-router";
import { Loaded, SongsPlaceholder } from "#/components/loaded.tsx";
import { EmptyState } from "#/components/page.tsx";
import { Screen } from "#/components/screen.tsx";
import { ComputedPlaylistView } from "#/components/smart-playlist-view.tsx";
import { smartRows } from "#/lib/smart-rows.ts";
import { useSmartTree } from "#/lib/use-smart.ts";

export const Route = createFileRoute("/smart/computed/$key")({ component: ComputedPlaylistPage });

/** A playlist a "Group by" folder works out, for as long as its folder and tags are there. */
function ComputedPlaylistPage() {
	const { key } = Route.useParams();
	const tree = useSmartTree();
	const node = smartRows(tree.data ?? []).find((row) => row.key === `computed:${key}`)?.node;
	if (node?.type === "computed") {
		return <ComputedPlaylistView key={node.key} playlist={node} />;
	}
	return (
		<Screen>
			<Loaded queries={[tree]} what="this playlist" placeholder={<SongsPlaceholder />}>
				{() => <EmptyState kind="gone" title="This playlist is gone" />}
			</Loaded>
		</Screen>
	);
}

import { createFileRoute } from "@tanstack/react-router";
import { Loaded, SongsPlaceholder } from "#/components/loaded.tsx";
import { EmptyState } from "#/components/page.tsx";
import { Screen } from "#/components/screen.tsx";
import { ComputedPlaylistView, TagPlaylistView } from "#/components/smart-playlist-view.tsx";
import { computedKeySchema } from "#/lib/api.ts";
import { computedRowKey, rowOfList, smartRows } from "#/lib/smart-rows.ts";
import { useSmartRowTree } from "#/lib/use-smart.ts";

export const Route = createFileRoute("/smart/computed/$key")({ component: ComputedPlaylistPage });

/** A playlist a "Group by" folder works out, for as long as its folder and tags are there. */
function ComputedPlaylistPage() {
	const key = computedKeySchema.safeParse(Route.useParams().key).data;
	const tree = useSmartRowTree();
	const node = key && rowOfList(smartRows(tree.data ?? []), computedRowKey(key))?.node;
	if (key && node?.type === "tag") {
		return <TagPlaylistView key={node.key} tag={node} open={key} />;
	}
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

import { Tag as TagIcon } from "lucide-react";
import { type SearchItem, SearchSubmenu } from "#/components/search-submenu.tsx";
import { TagName, TagTreeName } from "#/components/tag-icon.tsx";
import type { Track } from "#/lib/api.ts";
import { useTagTracks } from "#/lib/use-tag-tracks.ts";

/**
 * Right-click "Tag" submenu: search existing tags or create one; a ticked tag (every song has it)
 * comes off again. Stays open for more.
 */
export function TagSubmenu({ tracks }: { tracks: readonly Track[] }) {
	const { tags, tag, untag } = useTagTracks(tracks);
	return (
		<SearchSubmenu
			label="Tag"
			icon={TagIcon}
			placeholder="Search or create tag (a/b nests)…"
			emptyHint="Use / to nest, e.g. Genre/House."
			items={tags}
			onPick={tag}
			onUnpick={untag}
			itemName={TagItemName}
		/>
	);
}

/** A tag in the menu: under its parent while nothing is typed, else on its own. */
function TagItemName({ item, nested }: { item: SearchItem; nested: boolean }) {
	return nested ? (
		<TagTreeName name={item.name} section="pickers" />
	) : (
		<TagName name={item.name} section="pickers" />
	);
}

import { Tag as TagIcon } from "lucide-react";
import { useState } from "react";
import { FieldSubmenu, SubmenuField } from "#/components/search-submenu.tsx";
import { TagTree } from "#/components/tag-tree.tsx";
import type { Track } from "#/lib/api.ts";
import { useOptionCursor } from "#/lib/option-cursor.ts";
import {
	bestMatch,
	newTagOption,
	type TagOption,
	tagOptionKey,
	tagRows,
} from "#/lib/tag-options.ts";
import { useTagTracks } from "#/lib/use-tag-tracks.ts";

/**
 * Right-click "Tag" submenu: search existing tags or create one; a ticked tag (every song has it)
 * comes off again. Stays open for more.
 */
export function TagSubmenu({ tracks }: { tracks: readonly Track[] }) {
	const { tags, isOn, tag, untag } = useTagTracks(tracks);
	const [query, setQuery] = useState("");
	// Ticked or not from the press on, before the songs are read again.
	const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
	const ticked = (name: string) => toggled.get(tagOptionKey(name)) ?? isOn(name);
	const options: TagOption[] = [...tagRows(tags, query, () => true), ...newTagOption(tags, query)];
	const cursor = useOptionCursor({
		options,
		start: bestMatch(options, query),
		onPick: (option) => {
			const name = option.kind === "new" ? option.name : option.node.name;
			const puts = !ticked(name);
			if (puts) {
				tag(name);
			} else {
				untag(name);
			}
			setToggled((prev) => new Map(prev).set(tagOptionKey(name), puts));
			setQuery("");
		},
	});
	return (
		<FieldSubmenu
			label="Tag"
			icon={TagIcon}
			className="w-64"
			onClosed={() => {
				setQuery("");
				setToggled(new Map());
			}}
		>
			<SubmenuField
				{...cursor.fieldProps(true)}
				value={query}
				onChange={(e) => {
					setQuery(e.target.value);
					cursor.restart();
				}}
				onKeyDown={(e) => {
					// The menu gets Escape only: its typeahead and arrows would take the field's keys.
					if (e.key !== "Escape") {
						e.stopPropagation();
					}
					cursor.takeKey(e);
				}}
				placeholder="Search or create tag (a/b nests)…"
			/>
			<TagTree cursor={cursor} isOn={ticked}>
				Use / to nest, e.g. Genre/House.
			</TagTree>
		</FieldSubmenu>
	);
}

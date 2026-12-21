import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { usePlayer } from "#/context/player-context.ts";
import { listTags } from "#/lib/api.ts";
import { useKeyScope } from "#/lib/keys.ts";
import { keepTagKeys } from "#/lib/tag-keys.ts";
import { getTagKeys, setTagKeys, tagKeyFor, useToggleTag } from "#/lib/use-tag-keys.ts";

/**
 * Tag keys that nothing nearer took (a song list's cursor, the song in the side panel): the key
 * turns its tag on or off for the playing song, unless a shortcut keeps it (`tagKeyFor`). Also
 * forgets the keys of tags that are gone.
 */
export function TagKeysListener() {
	const player = usePlayer();
	const toggleTag = useToggleTag();
	useKeyScope({
		name: "tag key, on the playing song",
		layer: "app",
		onKey: (e, reach) => {
			const tagId = reach === "all" ? tagKeyFor(e) : null;
			const current = player.current;
			if (tagId === null || current === null) {
				return false;
			}
			toggleTag(tagId, [current.id]);
			return true;
		},
	});

	const tags = useQuery({ queryKey: ["tags"], queryFn: listTags });
	useEffect(() => {
		if (tags.data) {
			setTagKeys(keepTagKeys(getTagKeys(), new Set(tags.data.map((t) => t.id))));
		}
	}, [tags.data]);
	return null;
}

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { usePlayer } from "#/context/player-context.ts";
import { listTags } from "#/lib/api.ts";
import { useKeyScope } from "#/lib/keys.ts";
import { keepTagKeys } from "#/lib/tag-keys.ts";
import { isTagging } from "#/lib/tagging-session.ts";
import { shortcutFor } from "#/lib/use-shortcuts.ts";
import { getTagKeys, setTagKeys, tagKeyOf, useToggleTag } from "#/lib/use-tag-keys.ts";
import { useWaveformShown } from "#/lib/use-waveform-shown.ts";

/**
 * Tag keys that nothing nearer took (a song list's cursor, the song in the side panel): the key
 * turns its tag on or off for the playing song. App shortcuts keep their keys, and so does the
 * grid editor while it is shown, unless songs are being tagged while listening. Also forgets the
 * keys of tags that are gone.
 */
export function TagKeysListener() {
	const player = usePlayer();
	const toggleTag = useToggleTag();
	const deckShown = useWaveformShown();
	useKeyScope({
		name: "tag key, on the playing song",
		layer: "app",
		onKey: (e, reach) => {
			const tagId = reach === "all" ? tagKeyOf(e) : null;
			const current = player.current;
			if (tagId === null || current === null) {
				return false;
			}
			const deckKey = deckShown && !isTagging() && shortcutFor(e, "deck") !== null;
			if (shortcutFor(e, "app") !== null || deckKey) {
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

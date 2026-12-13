import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { usePlayer } from "#/context/player-context.ts";
import { listTags } from "#/lib/api.ts";
import { keyTakenElsewhere } from "#/lib/keyboard.ts";
import { keepTagKeys } from "#/lib/tag-keys.ts";
import { isTagging } from "#/lib/tagging-session.ts";
import { shortcutFor } from "#/lib/use-shortcuts.ts";
import { getTagKeys, setTagKeys, tagKeyOf, useToggleTag } from "#/lib/use-tag-keys.ts";
import { useWaveformShown } from "#/lib/use-waveform-shown.ts";

/**
 * Tag keys outside a song list: the key turns its tag on or off for the playing song. A focused
 * list runs them itself (on its cursor's songs); app shortcuts keep their keys, and so does the
 * grid editor while it is shown, unless songs are being tagged while listening. Also forgets the keys of tags that are gone.
 */
export function TagKeysListener() {
	const player = usePlayer();
	const toggleTag = useToggleTag();
	const waveform = useWaveformShown();
	const latest = useRef({ current: player.current, waveform, toggleTag });
	latest.current = { current: player.current, waveform, toggleTag };

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			const tagId = tagKeyOf(e);
			const { current, waveform: deckShown, toggleTag: toggle } = latest.current;
			if (tagId === null || current === null || keyTakenElsewhere(e)) {
				return;
			}
			const deckKey = deckShown && !isTagging() && shortcutFor(e, "deck") !== null;
			if (shortcutFor(e, "app") !== null || deckKey) {
				return;
			}
			e.preventDefault();
			toggle(tagId, [current.id]);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	const tags = useQuery({ queryKey: ["tags"], queryFn: listTags });
	useEffect(() => {
		if (tags.data) {
			setTagKeys(keepTagKeys(getTagKeys(), new Set(tags.data.map((t) => t.id))));
		}
	}, [tags.data]);
	return null;
}

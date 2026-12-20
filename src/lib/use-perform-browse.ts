import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { listPlaylists, listTags, playlistTracks, type Track } from "#/lib/api.ts";
import { type BrowseList, browseLists } from "#/lib/perform-browse.ts";
import { useTracks } from "#/lib/queries.ts";
import { EMPTY_RULES } from "#/lib/smart-rules.ts";
import { trackHasTag } from "#/lib/tag-tree.ts";
import { useSmartPlaylists, useSmartPreview } from "#/lib/use-smart.ts";

const NO_TRACKS: readonly Track[] = [];

/** The lists the browser offers, read as the sidebar reads them. */
export function useBrowseLists(): BrowseList[] {
	const playlists = useQuery({ queryKey: ["playlists"], queryFn: listPlaylists });
	const smart = useSmartPlaylists();
	const tags = useQuery({ queryKey: ["tags"], queryFn: listTags });
	return useMemo(
		() => browseLists(playlists.data ?? [], smart.data ?? [], tags.data ?? []),
		[playlists.data, smart.data, tags.data],
	);
}

/** The songs of the open list, in the order it keeps them. */
export function useBrowseSongs(list: BrowseList | undefined): readonly Track[] {
	const library = useTracks().data ?? NO_TRACKS;
	const playlist = useQuery({
		queryKey: ["playlist-tracks", list?.kind === "playlist" ? list.id : -1],
		queryFn: () => playlistTracks(list?.kind === "playlist" ? list.id : -1),
		enabled: list?.kind === "playlist",
	});
	const smart = useSmartPreview(
		list?.kind === "smart" ? list.rules : EMPTY_RULES,
		list?.kind === "smart",
	);
	return useMemo(() => {
		switch (list?.kind) {
			case undefined:
				return NO_TRACKS;
			case "library":
				return library;
			case "playlist":
				return playlist.data ?? NO_TRACKS;
			case "smart": {
				const byId = new Map(library.map((track) => [track.id, track]));
				return (smart.data?.trackIds ?? []).flatMap((id) => byId.get(id) ?? []);
			}
			case "tag":
				return library.filter((track) => trackHasTag(track, list.path));
		}
	}, [list, library, playlist.data, smart.data]);
}

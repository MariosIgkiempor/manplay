import { Popover } from "@ui-sdk/react/popover";
import { ListPlus, Plus } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { ListOption, OptionCount, OptionList, TagOptionRow } from "#/components/tag-tree.tsx";
import { PopoverPopup } from "#/components/ui/popup.tsx";
import { usePlayer } from "#/context/player-context.ts";
import type { Track } from "#/lib/api.ts";
import { type OptionKey, useOptionCursor } from "#/lib/option-cursor.ts";
import { FLOATING_FRAME, WELL } from "#/lib/page-layout.ts";
import { NOW_PLAYING_ATTRIBUTE, pickRows } from "#/lib/playing-picker.ts";
import { type Point, pointerInWindow } from "#/lib/pointer.ts";
import { useAddToPlaylist } from "#/lib/use-add-to-playlist.ts";
import { useShortcut } from "#/lib/use-shortcuts.ts";
import { useTagTracks } from "#/lib/use-tag-tracks.ts";
import { cn } from "#/lib/utils.ts";

/** Where the picker opens: at the pointer, or over the playing song in the player bar. */
type Place = { kind: "pointer"; point: Point } | { kind: "song" };

function anchorFor(place: Place) {
	return {
		getBoundingClientRect: () => {
			if (place.kind === "pointer") {
				return new DOMRect(place.point.x, place.point.y, 0, 0);
			}
			const song = document.querySelector(`[${NOW_PLAYING_ATTRIBUTE}]`);
			return song?.getBoundingClientRect() ?? new DOMRect(16, window.innerHeight - 16, 0, 0);
		},
	};
}

/** The search field and the playlists and tags it finds, for one song. */
function PickerBody({ track, onClose }: { track: Track; onClose: () => void }) {
	const tracks = [track];
	const { playlists, add } = useAddToPlaylist(tracks);
	const { tags, isOn, tag } = useTagTracks(tracks);
	const [query, setQuery] = useState("");
	// Picked while the picker is open, ticked at once; the picker stays open for more.
	const [done, setDone] = useState<ReadonlySet<OptionKey>>(new Set());
	const { rows, start } = pickRows(query, playlists, tags);
	const cursor = useOptionCursor({
		options: rows,
		start,
		onPick: (row) => {
			switch (row.kind) {
				case "playlist":
				case "newPlaylist":
					add(row.name, row.kind === "newPlaylist");
					break;
				case "level":
					tag(row.node.name);
					break;
				case "new":
					tag(row.name);
			}
			setDone((prev) => new Set(prev).add(row.key));
			setQuery("");
		},
	});

	const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
		if (cursor.takeKey(e) || e.key !== "Escape") {
			return;
		}
		// Escape empties the field first, then closes, as every search field does.
		e.preventDefault();
		e.stopPropagation();
		if (query === "") {
			onClose();
		} else {
			setQuery("");
		}
	};

	return (
		<div className={cn(WELL, "w-72 p-1")}>
			<div className="truncate px-2 pt-1 pb-1.5 text-muted-foreground text-xs">
				Add “{track.title}” to
			</div>
			<input
				{...cursor.fieldProps(true)}
				// biome-ignore lint/a11y/noAutofocus: the picker opens from a key, to type into at once
				autoFocus
				value={query}
				onChange={(e) => {
					setQuery(e.target.value);
					cursor.restart();
				}}
				onKeyDown={onKeyDown}
				placeholder="Search or create a playlist or tag…"
				aria-label="Search or create a playlist or tag"
				className="mb-1 h-8 w-full rounded-md border bg-background px-2 text-sm outline-none focus-visible:border-ring"
			/>
			<OptionList cursor={cursor}>
				{rows.map((row, index) => {
					const at = { cursor, index, on: done.has(row.key) };
					switch (row.kind) {
						case "playlist":
							return (
								<ListOption key={row.key} {...at} end={<OptionCount count={row.count} />}>
									<ListPlus className="text-muted-foreground" />
									<span className="min-w-0 flex-1 truncate">{row.name}</span>
								</ListOption>
							);
						case "newPlaylist":
							return (
								<ListOption key={row.key} {...at}>
									<Plus className="text-primary" />
									<span className="min-w-0 flex-1 truncate">New playlist “{row.name}”</span>
								</ListOption>
							);
						default:
							return (
								<TagOptionRow
									key={row.key}
									{...at}
									option={row}
									on={at.on || (row.kind === "level" && isOn(row.node.name))}
								/>
							);
					}
				})}
				{rows.length === 0 && (
					<div className="px-2 py-1.5 text-muted-foreground text-sm">
						Type a name to make a playlist or tag.
					</div>
				)}
			</OptionList>
		</div>
	);
}

/**
 * The playing song's playlist and tag picker, on its key (A at first) from anywhere: it opens at
 * the pointer, or over the song in the player bar when the pointer is outside the window. Type to
 * find or make a playlist or tag, Enter to add the song; it stays open for more until Escape.
 */
export function PlayingPicker() {
	const { current } = usePlayer();
	const [place, setPlace] = useState<Place | null>(null);
	useShortcut("addPlaying", () => {
		if (current === null) {
			return;
		}
		const point = pointerInWindow();
		setPlace(point ? { kind: "pointer", point } : { kind: "song" });
	});
	const open = place !== null && current !== null;
	return (
		<Popover open={open} onOpenChange={(next) => !next && setPlace(null)}>
			{open && (
				<PopoverPopup
					anchor={anchorFor(place)}
					side={place.kind === "song" ? "top" : "bottom"}
					align="start"
					sideOffset={place.kind === "song" ? 8 : 4}
					collisionPadding={12}
					aria-label="Add the playing song to a playlist or tag"
					className={FLOATING_FRAME}
				>
					<PickerBody track={current} onClose={() => setPlace(null)} />
				</PopoverPopup>
			)}
		</Popover>
	);
}

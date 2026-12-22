import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback, useRef } from "react";
import { useUndo } from "#/context/undo-context.ts";
import { useActionState } from "#/lib/action-state.ts";
import type { Track } from "#/lib/api.ts";
import {
	type AimAnswer,
	type DropSide,
	type DropZone,
	isSidebarItem,
	type Landing,
	type SidebarItemDrag,
	startDrag,
	useDropZone,
} from "#/lib/drag-drop.ts";
import { popLanded, riseFrom } from "#/lib/drop-motion.ts";
import { type SongTarget, songDropVerdict } from "#/lib/sidebar-drop.ts";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { addTracksToPlaylist } from "#/lib/use-add-to-playlist.ts";
import { TAG_REFRESH, tagTracksUndoable } from "#/lib/use-tag-tracks.ts";
import { cn } from "#/lib/utils.ts";

/** Songs dropped on a playlist (added to it) or a tag (tagged with it). */
interface SongDrop {
	target: Exclude<SongTarget, { kind: "smart" }>;
	tracks: readonly Track[];
}

interface DropRowProps {
	className: string;
	/** Where songs dropped on the row go. */
	songs?: SongTarget | undefined;
	/** The row as an item that can be picked up and moved. */
	item?: SidebarItemDrag | undefined;
	/** What is picked up with the row: the row itself, or a tag with its subtags. */
	pickUp?: ((row: HTMLElement) => HTMLElement) | undefined;
	/** How the row answers a dragged sidebar item. */
	aimItem?: ((payload: SidebarItemDrag, share: number) => AimAnswer) | undefined;
	/** Carries out a dropped sidebar item; `row` is this row, for showing how it went. */
	dropItem?: ((payload: SidebarItemDrag, side: DropSide, row: HTMLElement) => Landing) | undefined;
	/** Dimmed: picked up and being moved. */
	carried?: boolean;
	/** A drag rested on the row: a folded tag opens. */
	rest?: DropZone["rest"];
	/** Why songs dropped on the row could not be added or tagged; `null` once a drop works. */
	onSongsError?: ((error: unknown) => void) | undefined;
	/** The tutorial's name for the row, when it points songs at it. */
	tour?: TourTarget | undefined;
	children: ReactNode;
}

/**
 * A sidebar row that takes dropped songs (a playlist adds them, a tag tags them, a smart playlist
 * refuses) and moves with the pointer to a new place in its list. A drop that takes a moment
 * pulses the row; once done it springs as the songs land, with how many were new rising from
 * its end; if it fails it shakes.
 */
export function DropRow({
	className,
	songs,
	item,
	pickUp,
	aimItem,
	dropItem,
	rest,
	onSongsError,
	tour,
	carried = false,
	children,
}: DropRowProps) {
	const row = useRef<HTMLDivElement | null>(null);
	const queryClient = useQueryClient();
	const { record } = useUndo();
	const action = useActionState(
		({ target, tracks }: SongDrop) =>
			target.kind === "playlist"
				? addTracksToPlaylist(
						{ id: target.id, name: target.name },
						tracks.map((t) => t.id),
						false,
						record,
					)
				: tagTracksUndoable(target.name, tracks, record).then((done) => done.added),
		{
			onDone: async (added, { target }) => {
				onSongsError?.(null);
				const landed = row.current;
				if (landed !== null) {
					popLanded(landed);
					if (added > 0) {
						riseFrom(landed, `+${added.toLocaleString()}`);
					}
				}
				const refresh =
					target.kind === "playlist" ? (["playlists", "playlist-tracks"] as const) : TAG_REFRESH;
				for (const key of refresh) {
					await queryClient.invalidateQueries({ queryKey: [key] });
				}
			},
			onFailed: (error) => onSongsError?.(error),
		},
	);
	const zoneRef = useDropZone({
		aim: (payload, share) => {
			if (isSidebarItem(payload)) {
				return aimItem?.(payload, share) ?? null;
			}
			return songs === undefined || payload.type !== "songs"
				? null
				: { side: "into", mark: "row", verdict: songDropVerdict(payload.tracks, songs) };
		},
		drop: (payload, side, target) => {
			if (isSidebarItem(payload)) {
				return dropItem?.(payload, side, target) ?? "origin";
			}
			if (payload.type === "songs" && songs !== undefined && songs.kind !== "smart") {
				void action.start({ target: songs, tracks: payload.tracks }, [target]);
			}
			return "zone";
		},
		rest,
	});
	const ref = useCallback(
		(element: HTMLDivElement | null) => {
			row.current = element;
			zoneRef(element);
		},
		[zoneRef],
	);
	return (
		<div
			ref={ref}
			className={cn(className, "transition-[color,background-color,opacity]")}
			data-carried={carried}
			{...(tour === undefined ? {} : tourTarget(tour))}
			onPointerDown={
				item === undefined
					? undefined
					: (e) => {
							const pressed = e.currentTarget;
							startDrag(e, {
								origin: pickUp?.(pressed) ?? pressed,
								face: pressed,
								payload: () => item,
							});
						}
			}
		>
			{children}
		</div>
	);
}

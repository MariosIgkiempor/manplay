import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { Paintbrush } from "lucide-react";
import { useEffect, useRef } from "react";
import { Caps } from "#/components/key-recorder.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { type UndoEntry, useUndo } from "#/context/undo-context.ts";
import type { Track } from "#/lib/api.ts";
import { useExitGhost } from "#/lib/exit-ghost.ts";
import { useKeyScope } from "#/lib/keys.ts";
import {
	type Brush,
	endStroke,
	getBrush,
	hasBrushTag,
	type Stroke,
	stopPainting,
	strokeChanges,
	useBrush,
} from "#/lib/paint-mode.ts";
import { tagLeaf } from "#/lib/tag-tree.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { queueTagChange, takenOffText } from "#/lib/use-tag-keys.ts";
import { TAG_REFRESH, tagTracksUndoable, untagTracksUndoable } from "#/lib/use-tag-tracks.ts";

const songsText = (n: number) => (n === 1 ? "1 song" : `${n} songs`);

/**
 * Lands a stroke once the tag changes before it are done: the songs it changes take the brush's
 * tag or lose it, as one undo. Whether it adds is read again from the first song as the library
 * has it now, since the row may have shown its tags from before the last change. The note to
 * show, or null when nothing changed.
 */
async function landStroke(
	queryClient: QueryClient,
	record: (entry: UndoEntry) => void,
	drawn: Stroke,
	name: string,
): Promise<string | null> {
	const library = queryClient.getQueryData<readonly Track[]>(["tracks"]) ?? [];
	const byId = new Map(library.map((t) => [t.id, t]));
	const first = byId.get(drawn.ids[0] ?? -1);
	const done = first ? { ...drawn, adds: !hasBrushTag(first.tags, name) } : drawn;
	const tracks = strokeChanges(done, name, (id) => byId.get(id)?.tags).flatMap(
		(id) => byId.get(id) ?? [],
	);
	if (tracks.length === 0) {
		return null;
	}
	const what = tagLeaf(name);
	let lost = "";
	if (done.adds) {
		lost = takenOffText((await tagTracksUndoable(name, tracks, record)).takenOff);
	} else {
		await untagTracksUndoable(name, tracks, record, { withSubtags: false });
	}
	await Promise.all(TAG_REFRESH.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
	return done.adds
		? `Tagged ${songsText(tracks.length)} ${what}${lost}`
		: `Took ${what} off ${songsText(tracks.length)}`;
}

/** Lands each stroke as it ends (the button let go anywhere), and says so. */
function useStrokes() {
	const queryClient = useQueryClient();
	const { record, note } = useUndo();
	const latest = useRef({ record, note });
	latest.current = { record, note };
	useEffect(() => {
		const land = async () => {
			const { record: keep, note: say } = latest.current;
			// The stroke and the brush are taken now; the change waits its turn.
			const drawn = endStroke();
			const brush = getBrush();
			if (drawn === null || brush === null) {
				return;
			}
			try {
				const text = await queueTagChange(() => landStroke(queryClient, keep, drawn, brush.name));
				if (text !== null) {
					say(text);
				}
			} catch (e) {
				say(`Could not paint: ${String(e)}`);
				await queryClient.invalidateQueries({ queryKey: ["tracks"] });
			}
		};
		const onUp = () => void land();
		window.addEventListener("pointerup", onUp);
		window.addEventListener("pointercancel", onUp);
		return () => {
			window.removeEventListener("pointerup", onUp);
			window.removeEventListener("pointercancel", onUp);
		};
	}, [queryClient]);
}

/**
 * While painting: what the brush is, how to use it, and Stop, floating above the player. Song
 * rows take the brush's tag when pressed or dragged across (see `paint-mode.ts`).
 */
export function PaintBar() {
	useStrokes();
	const brush = useBrush();
	// Escape stops painting, before a list or a card hears it.
	useKeyScope(
		brush === null
			? null
			: {
					name: "paint brush",
					layer: "overlay",
					onKey: (e) => {
						if (e.key !== "Escape") {
							return false;
						}
						stopPainting();
						return true;
					},
				},
	);
	return brush && <Painting brush={brush} />;
}

function Painting({ brush }: { brush: Brush }) {
	const leave = useExitGhost();
	return (
		<output
			ref={leave}
			className="motion-pop fixed bottom-32 left-1/2 z-40 flex -translate-x-1/2 animate-in items-center gap-3 rounded-full border bg-popover py-1.5 pr-1.5 pl-4 text-sm shadow-md fade-in-0 zoom-in-95 motion-reduce:animate-none"
		>
			<Paintbrush className="size-4 text-primary" />
			<span>
				Painting with <TagName name={brush.name} section="tagging" className="font-medium" />
			</span>
			<span className="text-muted-foreground text-xs">Press or drag across songs</span>
			<Button
				type="button"
				size="sm"
				variant="secondary"
				onClick={stopPainting}
				{...tourTarget("paint-stop")}
			>
				Stop <Caps caps={["esc"]} />
			</Button>
		</output>
	);
}

import {
	createContext,
	type PointerEvent,
	type ReactNode,
	useContext,
	useMemo,
	useRef,
} from "react";
import {
	type Aim,
	type DropMark,
	type DropZone,
	startDrag,
	useCarried,
	useDropZone,
} from "#/lib/drag-drop.ts";
import {
	type DragItem,
	type DragSession,
	type DropDest,
	type DropOp,
	dropOp,
	type PaneSource,
	sameSource,
} from "#/lib/drag-session.ts";
import { countOf } from "#/lib/format.ts";

type Transfer = (session: DragSession, dest: DropDest, op: DropOp) => void;

const TransferContext = createContext<Transfer | null>(null);

/** Gives every file pane inside it the way to carry out a drop that lands in another pane. */
export function DragProvider({
	onTransfer,
	children,
}: {
	onTransfer: Transfer;
	children: ReactNode;
}) {
	const latest = useRef(onTransfer);
	latest.current = onTransfer;
	const transfer = useMemo<Transfer>(() => (s, d, op) => latest.current(s, d, op), []);
	return <TransferContext.Provider value={transfer}>{children}</TransferContext.Provider>;
}

interface Options {
	pane: 0 | 1;
	source: PaneSource;
	/** The row at `path`, for the dragged card and the transfer. */
	describe: (path: string) => DragItem | undefined;
	selected: ReadonlySet<string>;
	/** Called when an unselected row starts dragging, so the drag acts on just that row. */
	selectOnly: (path: string) => void;
	/** What the folder at `path` is called on the dragged card: its name, or the pane's for its top folder. */
	nameOf: (path: string) => string;
	/** A plain move between two library folders, which the pane runs itself (with undo). */
	onLibraryMove?: (paths: string[], dest: string) => void;
	/** Opens a folder the drag has rested on. */
	spring?: { isClosedFolder: (path: string) => boolean; open: (path: string) => void };
}

/**
 * A folder that cannot take what is carried (itself, where the files already are, another
 * place's folder) says nothing, and keeps the folder around it from taking the drop instead.
 */
const REFUSED: Aim = { side: "into", mark: "none", verdict: { accepts: false, reason: "" } };

/** What a drop of `count` files into the folder called `into` would do, said on the dragged card. */
export const dropVerb = (op: DropOp, count: number, into: string) =>
	`${op === "move" ? "Move" : "Copy"} ${countOf(count, "item")} to “${into}”`;

/**
 * Dragging rows of a file pane onto folders, across panes, with the app's own drag
 * (`drag-drop.ts`): picking rows up, the folders that take them and what a drop there does, and
 * which rows to show as being carried.
 */
export function useFileDrag(options: Options) {
	const transfer = useContext(TransferContext);
	if (transfer === null) {
		throw new Error("useFileDrag must be used inside <DragProvider>");
	}
	// Read when a drag needs them, which is later than the render that made the handlers.
	const latest = useRef(options);
	latest.current = options;
	const carried = useCarried();
	const { source } = options;

	return {
		/** Paths of the rows from this pane that are being carried. */
		carried: useMemo<ReadonlySet<string>>(
			() =>
				carried?.type === "files" && sameSource(carried.source, source)
					? new Set(carried.items.map((i) => i.path))
					: new Set(),
			[carried, source],
		),
		/** Call from a row's `onPointerDown`: the selection goes when the row is in it, else the row alone. */
		pickUp: (event: PointerEvent<HTMLElement>, path: string) =>
			startDrag(event, {
				origin: event.currentTarget,
				payload: () => {
					const now = latest.current;
					const inSelection = now.selected.has(path);
					if (!inSelection) {
						now.selectOnly(path);
					}
					const items = (inSelection ? [...now.selected] : [path]).flatMap(
						(p) => now.describe(p) ?? [],
					);
					return items.length === 0 ? null : { type: "files", source: now.source, items };
				},
			}),
		/** The drop zone of the folder at `path`, lit as `mark` says when it would take the drop. */
		folder: (path: string, mark: DropMark = "row"): DropZone => {
			const destOf = (): DropDest => ({
				pane: latest.current.pane,
				source: latest.current.source,
				path,
			});
			return {
				aim: (payload) => {
					if (payload.type !== "files") {
						return null;
					}
					const op = dropOp(payload, destOf());
					return op === null
						? REFUSED
						: {
								side: "into",
								mark,
								verdict: {
									accepts: true,
									verb: dropVerb(op, payload.items.length, latest.current.nameOf(path)),
								},
							};
				},
				drop: (payload) => {
					const dest = destOf();
					const op = payload.type === "files" ? dropOp(payload, dest) : null;
					if (payload.type !== "files" || op === null) {
						return "zone";
					}
					const { onLibraryMove } = latest.current;
					if (op === "move" && payload.source.kind === "library" && onLibraryMove) {
						onLibraryMove(
							payload.items.map((i) => i.path),
							path,
						);
					} else {
						transfer(payload, dest, op);
					}
					return "zone";
				},
				rest: (payload) => {
					const spring = latest.current.spring;
					if (payload.type === "files" && spring?.isClosedFolder(path)) {
						spring.open(path);
					}
				},
			};
		},
	};
}

export type FileDrag = ReturnType<typeof useFileDrag>;

const NO_ZONE: DropZone = {};

/** A ref making its element the drop zone of the folder at `path`; of nothing when `path` is `null`. */
export function useFolderDrop(
	drag: Pick<FileDrag, "folder">,
	path: string | null,
	mark?: DropMark,
) {
	return useDropZone(path === null ? NO_ZONE : drag.folder(path, mark));
}

import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { UndoContext, type UndoEntry } from "#/context/undo-context.ts";
import { useExitGhost } from "#/lib/exit-ghost.ts";
import { inPhoneLayout } from "#/lib/use-phone-layout.ts";
import { isShortcut } from "#/lib/use-shortcuts.ts";
import { cn } from "#/lib/utils.ts";

const MAX_ENTRIES = 50;
const REFRESH = [
	"fs",
	"tracks",
	"playlists",
	"playlist-tracks",
	"tags",
	"library-status",
	"audit",
	"tag-values",
	"file-tags",
];

/** What an undo says it did. `id` tells one note from the next, even when they read the same. */
interface Toast {
	id: number;
	text: string;
	error: boolean;
}

/**
 * The note an undo (or a tag key) leaves above the status bar: it rises in on the spring and fades as it goes,
 * and a newer note takes its place by fading the older one out under it.
 */
function ToastNote({ toast }: { toast: Toast }) {
	const leave = useExitGhost();
	return (
		<output
			ref={leave}
			className={cn(
				"fixed bottom-20 left-1/2 z-50 max-w-lg -translate-x-1/2 animate-in rounded-md border bg-popover px-3 py-2 text-sm shadow-md fade-in-0 slide-in-from-bottom-2 motion-pop motion-reduce:animate-none",
				// Over a phone's sheets, and its tabs, small player and Undo card, or its keyboard.
				"max-sm:z-[70] max-sm:bottom-[calc(max(env(safe-area-inset-bottom)+3.25rem+var(--phone-float,0px),var(--keyboard,0px))+0.5rem)] max-sm:w-max max-sm:max-w-[calc(100vw-2rem)]",
				toast.error && "text-destructive",
			)}
		>
			{toast.text}
		</output>
	);
}

/** App-wide undo stack for file, tag, playlist and library-tag operations; Cmd+Z undoes the last. */
export function UndoProvider({ children }: { children: ReactNode }) {
	const queryClient = useQueryClient();
	const stack = useRef<UndoEntry[]>([]);
	const running = useRef(false);
	const [label, setLabel] = useState<string | null>(null);
	const [recorded, setRecorded] = useState(0);
	const [toast, setToast] = useState<Toast | null>(null);
	const toasts = useRef(0);
	const showToast = useCallback((text: string, error: boolean) => {
		toasts.current += 1;
		setToast({ id: toasts.current, text, error });
	}, []);

	useEffect(() => {
		if (toast === null) {
			return;
		}
		const timer = setTimeout(() => setToast(null), toast.error ? 8000 : 2500);
		return () => clearTimeout(timer);
	}, [toast]);

	const record = useCallback((entry: UndoEntry) => {
		stack.current = [...stack.current, entry].slice(-MAX_ENTRIES);
		setLabel(entry.label);
		setRecorded((n) => n + 1);
	}, []);

	const undo = useCallback(async () => {
		const entry = stack.current.at(-1);
		if (!entry || running.current) {
			return;
		}
		running.current = true;
		try {
			await entry.run();
			stack.current = stack.current.slice(0, -1);
			showToast(`Undid ${entry.label}`, false);
		} catch (e) {
			stack.current = [];
			showToast(`Could not undo ${entry.label}: ${String(e)}`, true);
		} finally {
			running.current = false;
			setLabel(stack.current.at(-1)?.label ?? null);
			await Promise.all(REFRESH.map((k) => queryClient.invalidateQueries({ queryKey: [k] })));
		}
	}, [queryClient, showToast]);

	// ⌘Z (or the key chosen in Settings), except while typing (fields keep their own undo) or
	// with a dialog open.
	useEffect(() => {
		const onKey = (ev: KeyboardEvent) => {
			if (!isShortcut(ev, "undo")) {
				return;
			}
			const el = ev.target instanceof HTMLElement ? ev.target : null;
			if (el?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) {
				return;
			}
			ev.preventDefault();
			void undo();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [undo]);

	const note = useCallback(
		(text: string, about?: { undoable?: boolean; failed?: boolean }) => {
			if (!(about?.undoable && inPhoneLayout())) {
				showToast(text, about?.failed ?? false);
			}
		},
		[showToast],
	);

	const api = useMemo(
		() => ({ record, undo, canUndo: label !== null, label, recorded, note }),
		[record, undo, label, recorded, note],
	);

	return (
		<UndoContext.Provider value={api}>
			{children}
			{toast && <ToastNote key={toast.id} toast={toast} />}
		</UndoContext.Provider>
	);
}

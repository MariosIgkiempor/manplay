import { useCallback, useRef } from "react";
import { useKeyScope } from "#/lib/keys.ts";

const FIELDS = "input:not([type=file]), select";

/** Key table for the panel itself: `j`/`k`/`i` move between fields, `h`/Esc return to the list. */
function panelKeys(
	panel: HTMLElement | null,
	last: { current: HTMLElement | null },
	focusFiles: () => unknown,
): Record<string, () => unknown> {
	const list = [...(panel?.querySelectorAll<HTMLElement>(FIELDS) ?? [])].filter(
		(el) => el.offsetParent !== null,
	);
	const at = last.current ? list.indexOf(last.current) : -1;
	const go = (i: number) => {
		const el = list[Math.min(list.length - 1, Math.max(0, i))];
		if (el) {
			last.current = el;
			el.scrollIntoView({ block: "nearest" });
			el.focus();
		}
	};
	return {
		h: focusFiles,
		Escape: focusFiles,
		j: () => go(at + 1),
		k: () => go(at === -1 ? 0 : at - 1),
		i: () => go(Math.max(at, 0)),
		Enter: () => go(Math.max(at, 0)),
	};
}

/** Escape in one of the panel's fields: focus goes to the panel, which remembers the field. */
function leaveField(
	ev: KeyboardEvent,
	panel: HTMLElement,
	last: { current: HTMLElement | null },
): boolean {
	if (ev.key !== "Escape" || !(ev.target instanceof HTMLElement)) {
		return false;
	}
	last.current = ev.target;
	panel.focus();
	return true;
}

/** The app's side panel, where the tag editor shows. */
const getPanel = () => document.querySelector<HTMLElement>("[data-detail-panel]");

/**
 * Vim-style hand-off between the file list and the tag editor in the side panel. `L` in the list
 * focuses the panel; there `j`/`k` pick a field, `i`/Enter edit it, Esc leaves the field, and
 * `h`/Esc go back to the list. `enabled` is true while the panel shows the tag editor.
 */
export function useTagPanelNav({
	root,
	hasTarget,
	activePane,
	open,
	enabled,
}: {
	root: React.RefObject<HTMLElement | null>;
	hasTarget: boolean;
	activePane: number;
	open: () => void;
	enabled: boolean;
}) {
	/** Field last focused, so `j`/`k` continue from there. */
	const last = useRef<HTMLElement | null>(null);

	const focusTags = useCallback(() => {
		if (hasTarget) {
			open();
			// The panel may only just have opened: wait for it to render.
			requestAnimationFrame(() => requestAnimationFrame(() => getPanel()?.focus()));
		}
	}, [hasTarget, open]);

	const focusFiles = () => {
		const pane = root.current?.querySelectorAll<HTMLElement>("[data-file-pane]")[activePane];
		pane?.focus();
		return pane !== undefined;
	};

	// The file list takes its own keys while focused; this is where focus goes back to after a
	// card, a menu or a field in the side panel closes or is left.
	useKeyScope({
		name: "file list",
		layer: "list",
		pane: "main",
		onKey: () => false,
		cursorTo: focusFiles,
	});

	// j/k/i/h and Escape while the side panel is active; Escape in a field hands focus to the
	// panel itself, remembering the field.
	useKeyScope(
		enabled
			? {
					name: "tag panel (files)",
					layer: "pane",
					pane: "panel",
					onKey: (ev, reach) => {
						const panel = getPanel();
						if (!panel || ev.metaKey || ev.ctrlKey || ev.altKey) {
							return false;
						}
						if (reach === "field") {
							return leaveField(ev, panel, last);
						}
						const run = reach === "all" ? panelKeys(panel, last, focusFiles)[ev.key] : undefined;
						run?.();
						return run !== undefined;
					},
				}
			: null,
	);

	return { focusTags };
}

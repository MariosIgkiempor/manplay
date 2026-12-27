import {
	createContext,
	type ReactNode,
	type RefObject,
	useContext,
	useEffect,
	useRef,
} from "react";
import type { MenuAction } from "#/components/menu.tsx";

const PanelMenuContext = createContext<RefObject<readonly MenuAction[]> | null>(null);

/**
 * Lets what is inside details add rows of its own to the `⋯` of their header on a phone, where the
 * top bar has no room for another button.
 */
export function PanelMenuRows({ children }: { children: ReactNode }) {
	const rows = useRef<readonly MenuAction[]>([]);
	return <PanelMenuContext.Provider value={rows}>{children}</PanelMenuContext.Provider>;
}

/** The rows added to the header's `⋯`, read as it opens. */
export function usePanelMenuRows(): () => readonly MenuAction[] {
	const rows = useContext(PanelMenuContext);
	return () => rows?.current ?? [];
}

/** Adds a row to the header's `⋯` for as long as it is given; false where there is no such menu. */
export function usePanelMenuRow(row: MenuAction | null): boolean {
	const rows = useContext(PanelMenuContext);
	useEffect(() => {
		if (!(rows && row)) {
			return;
		}
		rows.current = [...rows.current, row];
		return () => {
			rows.current = rows.current.filter((r) => r !== row);
		};
	}, [rows, row]);
	return rows !== null;
}

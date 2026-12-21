import { useEffect, useRef } from "react";
import type { ItemKind } from "#/lib/api.ts";

/** What can be asked of an item's page: to start editing this part of it. */
export type PageEdit = "icon" | "export-name" | "rules" | "rename";

/** The item a page shows. */
export interface PageItem {
	kind: ItemKind;
	id: number;
}

interface Ask {
	item: PageItem;
	edit: PageEdit;
}

// One ask at a time: the menu asks, then opens the page, and the page takes the ask once its
// editor is drawn (at once when it is already open). A newer ask replaces an untaken one.
let pending: Ask | null = null;
const takers = new Set<() => void>();

/** Asks the page of `item` to start `edit` as soon as it shows. */
export function askPageEdit(item: PageItem, edit: PageEdit): void {
	pending = { item, edit };
	for (const take of takers) {
		take();
	}
}

/** Runs `onAsk` when a menu asks this page for `edit`; nothing while `item` is unknown. */
export function usePageEdit(item: PageItem | null, edit: PageEdit, onAsk: () => void): void {
	const latest = useRef(onAsk);
	latest.current = onAsk;
	const kind = item?.kind;
	const id = item?.id;
	useEffect(() => {
		if (kind === undefined || id === undefined) {
			return;
		}
		const take = () => {
			if (pending?.item.kind === kind && pending.item.id === id && pending.edit === edit) {
				pending = null;
				latest.current();
			}
		};
		take();
		takers.add(take);
		return () => {
			takers.delete(take);
		};
	}, [kind, id, edit]);
}

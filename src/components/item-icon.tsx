import { ListMusic, Sparkles, Tag } from "lucide-react";
import type { ReactNode } from "react";
import type { ItemKind } from "#/lib/api.ts";

/** The mark of each kind of shared item, as the sidebar draws it. */
export const ITEM_ICON: Record<ItemKind, ReactNode> = {
	tag: <Tag />,
	playlist: <ListMusic />,
	smart_playlist: <Sparkles />,
};

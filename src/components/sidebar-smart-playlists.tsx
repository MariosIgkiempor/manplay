import { Link } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { HiddenItems, ScopeMark } from "#/components/item-sharing.tsx";
import { RowMenu } from "#/components/menu.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { AddButton } from "#/components/sidebar-create.tsx";
import { DropRow } from "#/components/sidebar-drop-row.tsx";
import { GroupHeading } from "#/components/sidebar-parts.tsx";
import {
	CHILD_PAD,
	HOVER_ACTION,
	listRow,
	pageRow,
	rowBase,
	rowClass,
	usePerformedList,
} from "#/components/sidebar-row.ts";
import type { SmartListing } from "#/lib/api.ts";
import type { DragPayload } from "#/lib/drag-drop.ts";
import { DROP_HOLD } from "#/lib/drag-drop.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { groupRows, rowsShown } from "#/lib/sidebar-hold.ts";
import type { OrderList } from "#/lib/sidebar-order.ts";
import { unfoldOnRest, useOrderedList } from "#/lib/use-ordered-list.ts";
import { useStoredFlag } from "#/lib/use-pane-width.ts";
import { useCreateSmartPlaylist } from "#/lib/use-smart.ts";
import { shareableSmart, useSmartPlaylistMenu } from "#/lib/use-smart-playlist-menu.tsx";

const SMART: OrderList = { kind: "smart" };
const smartKey = (p: SmartListing) => String(p.id);
const movedSmart = (payload: DragPayload) => (payload.type === "smart" ? payload.key : null);

/** Smart playlists in the sidebar: rules kept in the library, songs worked out live. */
export function SidebarSmartPlaylists() {
	const menu = useSmartPlaylistMenu();
	const { list, openId } = menu;
	const performed = usePerformedList();
	const rowOf = (p: SmartListing) =>
		listRow(
			performed,
			`smart:${p.id}`,
			{ to: "/smart/$id", params: { id: String(p.id) } } as const,
			p.id === openId,
		);
	const isOpen = (p: SmartListing) => rowOf(p).current;
	const create = useCreateSmartPlaylist();
	const [closed, setClosed] = useStoredFlag("manplay.sidebar.smartClosed");
	const everything = list.data ?? [];
	const visible = everything.filter((p) => !p.hidden);
	const rows = groupRows(!closed, visible.some(isOpen));
	const shownAll = rows === "all";
	const error = create.error ?? menu.error;
	const order = useOrderedList(SMART, visible, smartKey, movedSmart);

	return (
		<div {...LIST_GROUP} {...DROP_HOLD} className="space-y-0.5">
			<GroupHeading
				label="Smart playlists"
				zone={unfoldOnRest(closed, () => setClosed(false))}
				icon={<Sparkles />}
				open={!closed}
				shown={rows !== "none"}
				onToggle={() => setClosed(!closed)}
				action={
					<AddButton
						label="New smart playlist"
						tour="smart-add"
						className={HOVER_ACTION}
						onClick={() => {
							setClosed(false);
							create.mutate();
						}}
					/>
				}
			/>
			{rowsShown(rows, order.shown, isOpen).map((p) => (
				<RowMenu key={p.id} label={p.name} items={menu.entries(p)}>
					<DropRow
						className={rowClass(isOpen(p))}
						carried={order.isCarried(smartKey(p))}
						songs={{ kind: "smart", name: p.name }}
						item={{ type: "smart", key: smartKey(p), label: p.name }}
						aimItem={order.aimAt(smartKey(p))}
						dropItem={order.dropAt(smartKey(p))}
					>
						<Link
							{...rowOf(p).link}
							className={rowBase}
							{...pageRow(p.name)}
							style={{ paddingLeft: CHILD_PAD }}
							draggable={false}
						>
							<Sparkles className="size-4 shrink-0 opacity-70" />
							<span className="min-w-0 truncate">{p.name}</span>
							<ScopeMark scope={p.scope ?? "shared"} held={p.held ?? false} />
						</Link>
					</DropRow>
				</RowMenu>
			))}
			{shownAll && (
				<HiddenItems
					items={everything
						.filter((p) => p.hidden)
						.map((p) => ({ key: String(p.id), name: p.name, item: shareableSmart(p) }))}
					onUnhide={menu.unhide}
				/>
			)}
			{menu.dialogs}
			{error != null && <ErrorLine className="px-2">{String(error)}</ErrorLine>}
		</div>
	);
}

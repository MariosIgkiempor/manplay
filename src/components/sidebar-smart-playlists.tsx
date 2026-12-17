import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { FileOutput, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import { HiddenItems, ScopeMark } from "#/components/item-sharing.tsx";
import { RowMenu } from "#/components/menu.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { AddButton } from "#/components/sidebar-create.tsx";
import { DropRow } from "#/components/sidebar-drop-row.tsx";
import { GroupHeading } from "#/components/sidebar-parts.tsx";
import {
	CHILD_PAD,
	HOVER_ACTION,
	pageRow,
	rowBase,
	rowClass,
	useRowMatch,
} from "#/components/sidebar-row.ts";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { useActionState } from "#/lib/action-state.ts";
import { deleteSmartPlaylist, type SmartListing } from "#/lib/api.ts";
import type { DragPayload } from "#/lib/drag-drop.ts";
import { DROP_HOLD } from "#/lib/drag-drop.ts";
import { exportNameMenuLabel } from "#/lib/export-name.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { askPageEdit } from "#/lib/page-edit.ts";
import { groupRows, rowsShown } from "#/lib/sidebar-hold.ts";
import type { OrderList } from "#/lib/sidebar-order.ts";
import { useItemSharing } from "#/lib/use-item-sharing.tsx";
import { unfoldOnRest, useOrderedList } from "#/lib/use-ordered-list.ts";
import { useStoredFlag } from "#/lib/use-pane-width.ts";
import { SMART_KEY, useCreateSmartPlaylist, useSmartPlaylists } from "#/lib/use-smart.ts";

const SMART: OrderList = { kind: "smart" };
const smartKey = (p: SmartListing) => String(p.id);
const movedSmart = (payload: DragPayload) => (payload.type === "smart" ? payload.key : null);

/** Smart playlists in the sidebar: rules kept in the library, songs worked out live. */
export function SidebarSmartPlaylists() {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const matchRoute = useRowMatch();
	const list = useSmartPlaylists();
	const create = useCreateSmartPlaylist();
	const [deleting, setDeleting] = useState<SmartListing | null>(null);
	const [closed, setClosed] = useStoredFlag("manplay.sidebar.smartClosed");
	const m = matchRoute({ to: "/smart/$id" });
	const active = m ? Number(m.id) : null;
	const rows = groupRows(!closed, active !== null);
	const shownAll = rows === "all";
	const remove = useActionState((id: number) => deleteSmartPlaylist(id), {
		removes: true,
		// Its open page leaves first, so what scrolls away is the playlist, not the page for a missing one.
		onDone: async (_, id) => {
			if (active === id) {
				await navigate({ to: "/" });
			}
			await queryClient.invalidateQueries({ queryKey: SMART_KEY });
		},
	});
	const sharing = useItemSharing();
	const error = create.error ?? remove.error ?? sharing.error;
	const everything = list.data ?? [];
	const visible = everything.filter((p) => !p.hidden);
	const order = useOrderedList(SMART, visible, smartKey, movedSmart);
	const itemOf = (p: SmartListing) => ({
		kind: "smart_playlist" as const,
		id: p.id,
		name: p.name,
		scope: p.scope ?? "shared",
	});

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
			{shownAll && list.isSuccess && everything.length === 0 && (
				<p className="py-1 pr-2 text-muted-foreground text-xs" style={{ paddingLeft: CHILD_PAD }}>
					Playlists that fill themselves from tags and filters.
				</p>
			)}
			{rowsShown(rows, order.shown, (p) => p.id === active).map((p) => (
				<RowMenu
					key={p.id}
					label={p.name}
					items={[
						{
							label: exportNameMenuLabel(p.exportName),
							icon: <FileOutput />,
							onSelect: () => {
								askPageEdit({ kind: "smart_playlist", id: p.id }, "export-name");
								void navigate({ to: "/smart/$id", params: { id: String(p.id) } });
							},
						},
						"separator",
						...sharing.entries(itemOf(p)),
						"separator",
						{
							label: "Delete…",
							icon: <Trash2 />,
							destructive: true,
							onSelect: () => setDeleting(p),
						},
					]}
				>
					<DropRow
						className={rowClass(active === p.id)}
						carried={order.isCarried(smartKey(p))}
						songs={{ kind: "smart", name: p.name }}
						item={{ type: "smart", key: smartKey(p), label: p.name }}
						aimItem={order.aimAt(smartKey(p))}
						dropItem={order.dropAt(smartKey(p))}
					>
						<Link
							to="/smart/$id"
							params={{ id: String(p.id) }}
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
						.map((p) => ({ key: String(p.id), name: p.name, item: itemOf(p) }))}
					onUnhide={sharing.unhide}
				/>
			)}
			{sharing.dialogs}
			{error && <ErrorLine className="px-2">{String(error)}</ErrorLine>}
			{deleting && (
				<ConfirmDialog
					title={`Delete smart playlist “${deleting.name}”?`}
					confirmLabel="Delete smart playlist"
					destructive
					onCancel={() => setDeleting(null)}
					onConfirm={() => {
						const { id } = deleting;
						setDeleting(null);
						void remove.start(id);
					}}
				>
					<Facts label="Its rules go. The songs stay in your library, and drives keep it until their next export.">
						<Fact tone="lost">Rules</Fact>
						<Fact tone="kept">Songs</Fact>
						<Fact tone="kept">On drives until next export</Fact>
					</Facts>
				</ConfirmDialog>
			)}
		</div>
	);
}

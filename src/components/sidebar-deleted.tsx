import { Link } from "@tanstack/react-router";
import { Activity, ArrowDownToLine, History, ScrollText } from "lucide-react";
import type { ReactNode } from "react";
import { GroupHeading, RowCount, RowTrailing } from "#/components/sidebar-parts.tsx";
import { CHILD_PAD, pageRow, rowBase, rowClass, useRowMatch } from "#/components/sidebar-row.ts";
import { compactCount } from "#/lib/format.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import {
	useEditHistoryDevices,
	useFileRemovals,
	useLibrarySyncStatus,
	useRecentlyDeletedCount,
	useSharingOn,
} from "#/lib/queries.ts";
import { groupRows } from "#/lib/sidebar-hold.ts";
import { inTutorialSandbox } from "#/lib/tutorial-sandbox.ts";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { useStoredFlag } from "#/lib/use-pane-width.ts";

const ACTIVITY_PAGES = ["/changes", "/history", "/deleted"] as const;
type ActivityPage = (typeof ACTIVITY_PAGES)[number];

/** A page of what happened to the shared library, under Activity. */
function ActivityRow({
	to,
	label,
	icon,
	trailing,
	tour,
}: {
	to: ActivityPage;
	label: string;
	icon: ReactNode;
	trailing?: ReactNode;
	tour?: TourTarget;
}) {
	const active = !!useRowMatch()({ to });
	return (
		<div className={rowClass(active)}>
			<Link
				to={to}
				className={rowBase}
				style={{ paddingLeft: `${CHILD_PAD}px` }}
				{...pageRow(label)}
				{...(tour === undefined ? {} : tourTarget(tour))}
			>
				<span className="[&_svg]:size-4">{icon}</span>
				<span className="truncate">{label}</span>
				{trailing}
			</Link>
		</div>
	);
}

/** How many deletions and removed songs wait to be let through or kept. */
function Held({ count }: { count: number }) {
	return (
		count > 0 && (
			<RowTrailing>
				<span className="text-warning">{compactCount(count)}</span>
			</RowTrailing>
		)
	);
}

/**
 * Under Organise while the library is shared, or while edits from when it was are kept: what
 * other devices changed lately (with Undo), every edit with who made it, and what was deleted
 * lately (with Restore). Folded until opened, with what waits for an answer on its heading.
 */
export function SidebarActivity() {
	const [open, setOpen] = useStoredFlag("manplay.sidebar.activityOpen");
	const matchRoute = useRowMatch();
	const openPage = ACTIVITY_PAGES.find((to) => Boolean(matchRoute({ to })));
	const sharing = useSharingOn();
	const kept = (useEditHistoryDevices().data?.length ?? 0) > 0;
	const held =
		(useLibrarySyncStatus().data?.hold?.count ?? 0) + (useFileRemovals().data?.length ?? 0);
	const deleted = useRecentlyDeletedCount();
	if (!(sharing || kept)) {
		return null;
	}
	// The tutorial points at these rows.
	const rows = groupRows(open || inTutorialSandbox(), openPage !== undefined);
	const shows = (page: ActivityPage) =>
		rows === "all" || (rows === "openPageOnly" && page === openPage);
	return (
		<div {...LIST_GROUP} className="space-y-0.5">
			<GroupHeading
				label="Activity"
				icon={<Activity />}
				open={open}
				shown={rows !== "none"}
				onToggle={() => setOpen(!open)}
				trailing={!shows("/changes") && sharing && <Held count={held} />}
			/>
			{shows("/changes") && sharing && (
				<ActivityRow
					to="/changes"
					label="Changes"
					icon={<ArrowDownToLine />}
					trailing={<Held count={held} />}
				/>
			)}
			{shows("/history") && (
				<ActivityRow to="/history" label="History" icon={<ScrollText />} tour="history-link" />
			)}
			{shows("/deleted") && sharing && (
				<ActivityRow
					to="/deleted"
					label="Recently deleted"
					icon={<History />}
					trailing={deleted > 0 && <RowCount n={deleted} />}
					tour="deleted-link"
				/>
			)}
		</div>
	);
}

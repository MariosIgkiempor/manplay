import { Link } from "@tanstack/react-router";
import { ArrowDownToLine, History, ScrollText } from "lucide-react";
import { RowCount, RowTrailing } from "#/components/sidebar-parts.tsx";
import { pageRow, rowBase, rowClass, useRowMatch } from "#/components/sidebar-row.ts";
import { compactCount } from "#/lib/format.ts";
import {
	useEditHistoryDevices,
	useFileRemovals,
	useLibrarySyncStatus,
	useRecentlyDeletedCount,
	useSharingOn,
} from "#/lib/queries.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";

/** Under Organise while the library is shared: what was deleted lately, with Restore. */
export function SidebarRecentlyDeleted() {
	const active = !!useRowMatch()({ to: "/deleted" });
	const count = useRecentlyDeletedCount();
	if (!useSharingOn()) {
		return null;
	}
	return (
		<div className={rowClass(active)}>
			<Link
				to="/deleted"
				className={rowBase}
				{...pageRow("Recently deleted")}
				{...tourTarget("deleted-link")}
			>
				<span className="[&_svg]:size-4">
					<History />
				</span>
				<span className="truncate">Recently deleted</span>
				{count > 0 && <RowCount n={count} />}
			</Link>
		</div>
	);
}

/**
 * Under Organise while the library is shared: what other devices changed lately, with Undo. It
 * carries a count while deletions or removed songs wait to be let through or kept.
 */
export function SidebarLibraryChanges() {
	const active = !!useRowMatch()({ to: "/changes" });
	const held =
		(useLibrarySyncStatus().data?.hold?.count ?? 0) + (useFileRemovals().data?.length ?? 0);
	if (!useSharingOn()) {
		return null;
	}
	return (
		<div className={rowClass(active)}>
			<Link to="/changes" className={rowBase} {...pageRow("Changes")}>
				<span className="[&_svg]:size-4">
					<ArrowDownToLine />
				</span>
				<span className="truncate">Changes</span>
				{held > 0 && (
					<RowTrailing>
						<span className="text-warning">{compactCount(held)}</span>
					</RowTrailing>
				)}
			</Link>
		</div>
	);
}

/**
 * Under Organise while the library is shared, or while edits from when it was are kept: every
 * edit to the shared library's data, with who made it.
 */
export function SidebarEditHistory() {
	const active = !!useRowMatch()({ to: "/history" });
	const sharing = useSharingOn();
	const kept = (useEditHistoryDevices().data?.length ?? 0) > 0;
	if (!(sharing || kept)) {
		return null;
	}
	return (
		<div className={rowClass(active)}>
			<Link
				to="/history"
				className={rowBase}
				{...pageRow("History")}
				{...tourTarget("history-link")}
			>
				<span className="[&_svg]:size-4">
					<ScrollText />
				</span>
				<span className="truncate">History</span>
			</Link>
		</div>
	);
}

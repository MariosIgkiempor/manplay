import { Link } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { RowCount } from "#/components/sidebar-parts.tsx";
import { pageRow, rowBase, rowClass, useRowMatch } from "#/components/sidebar-row.ts";
import { useRecentlyDeletedCount, useSharingOn } from "#/lib/queries.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";

/** Under Organise while the library is shared: what was deleted lately, with Restore. */
export function SidebarDeleted() {
	const active = !!useRowMatch()({ to: "/deleted" });
	const deleted = useRecentlyDeletedCount();
	return (
		useSharingOn() && (
			<div className={rowClass(active)}>
				<Link
					to="/deleted"
					className={rowBase}
					{...pageRow("Recently deleted")}
					{...tourTarget("deleted-link")}
				>
					<span className="[&_svg]:size-4">
						<Trash2 />
					</span>
					<span className="truncate">Recently deleted</span>
					{deleted > 0 && <RowCount n={deleted} />}
				</Link>
			</div>
		)
	);
}

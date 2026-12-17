import { createFileRoute } from "@tanstack/react-router";
import { Page } from "#/components/page.tsx";
import { SidebarTagTree } from "#/components/sidebar-tag-tree.tsx";

export const Route = createFileRoute("/tags/")({ component: TagsPage });

/** Every tag, on a page of its own where there is no sidebar to list them. */
function TagsPage() {
	return (
		<Page title="Tags">
			<div className="touch-rows">
				<SidebarTagTree />
			</div>
		</Page>
	);
}

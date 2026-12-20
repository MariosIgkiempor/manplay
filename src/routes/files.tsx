import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ComputerOnly } from "#/components/computer-only.tsx";
import { FilesView } from "#/components/files-view.tsx";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

export const Route = createFileRoute("/files")({
	// `?target=<id>` shows that destination in the first pane instead of the library.
	validateSearch: (search: { target?: unknown }): { target?: number } => {
		const id = Number(search.target);
		return Number.isInteger(id) && id > 0 ? { target: id } : {};
	},
	component: FilesPage,
});

function FilesPage() {
	const { target } = Route.useSearch();
	const navigate = useNavigate();
	const phone = usePhoneLayout();
	return (
		<ComputerOnly work="files">
			<FilesView
				target={target}
				onSourceChange={(next) =>
					void navigate({
						to: "/files",
						search: next === undefined ? {} : { target: next },
						// On a phone Back leaves Files, not the last place picked in it.
						replace: phone,
					})
				}
			/>
		</ComputerOnly>
	);
}

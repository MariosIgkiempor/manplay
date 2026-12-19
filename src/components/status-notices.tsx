import { useNavigate } from "@tanstack/react-router";
import { DifferingCuesIndicator } from "#/components/differing-cues.tsx";
import { DuplicatesIndicator } from "#/components/duplicates.tsx";
import { IssuesIndicator } from "#/components/issues-drawer.tsx";
import { MissingIndicator } from "#/components/missing-files.tsx";
import { RestoreIndicator } from "#/components/restore.tsx";
import { SubtagClashesIndicator } from "#/components/subtag-clashes.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { useDevice } from "#/lib/queries.ts";

/** The library's problems that the side panel can list. */
type ProblemKind = "issues" | "duplicates" | "missing" | "subtagClashes" | "differingCues";

/**
 * The status bar's notices of the library's problems. Each opens its list in the side panel, and
 * closes it again while that list is the one showing.
 */
export function StatusNotices() {
	const detail = useDetail();
	const navigate = useNavigate();
	const { songs } = useDevice();
	const toggle = (kind: ProblemKind) => () =>
		detail.view?.kind === kind ? detail.close() : detail.open({ kind });
	return (
		<>
			<RestoreIndicator
				onClick={(id) => void navigate({ to: "/backups/$targetId", params: { targetId: id } })}
			/>
			{/* Problems of files, which a device that streams its songs has none of. */}
			{songs === "folder" && (
				<>
					<IssuesIndicator onClick={toggle("issues")} />
					<DuplicatesIndicator onClick={toggle("duplicates")} />
					<MissingIndicator onClick={toggle("missing")} />
				</>
			)}
			<SubtagClashesIndicator onClick={toggle("subtagClashes")} />
			<DifferingCuesIndicator onClick={toggle("differingCues")} />
		</>
	);
}

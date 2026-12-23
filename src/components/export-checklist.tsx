import { useMemo, useState } from "react";
import { ExportList } from "#/components/export-list.tsx";
import { ListBar } from "#/components/list-bar.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { EmptyLine } from "#/components/page.tsx";
import type { ExportSelection } from "#/lib/api.ts";
import { type ExportSources, exportGroups, rowCount } from "#/lib/export-rows.ts";
import { INSET_BOX, PAGE_SIDES } from "#/lib/page-layout.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { useExportSources, useOpenAtFirst } from "#/lib/use-usb-export.ts";
import { cn } from "#/lib/utils.ts";

/** Lists longer than this can be searched. */
const SEARCH_FROM = 8;

/**
 * The playlists, smart playlists and tags to send somewhere that is written whole, such as the
 * rekordbox file: the list of a drive's export, without what it changes there.
 */
export function ExportChecklist({
	selection,
	starting,
	onChange,
}: {
	selection: ExportSelection;
	/** The choice it opened with; the tags above its chosen ones start folded open. */
	starting: ExportSelection | null;
	onChange: (next: ExportSelection) => void;
}) {
	const { queries, sources } = useExportSources(selection.tagOnly);
	return (
		<Loaded queries={queries} what="your playlists and tags">
			{() =>
				sources && (
					<Checklist
						sources={sources}
						selection={selection}
						starting={starting}
						onChange={onChange}
					/>
				)
			}
		</Loaded>
	);
}

function Checklist({
	sources,
	selection,
	starting,
	onChange,
}: {
	sources: ExportSources;
	selection: ExportSelection;
	starting: ExportSelection | null;
	onChange: (next: ExportSelection) => void;
}) {
	const phone = usePhoneLayout();
	const [query, setQuery] = useState("");
	const [opened, setOpened] = useState<ReadonlySet<string> | null>(null);
	const openAtFirst = useOpenAtFirst(sources.tags, starting);
	const openTags = opened ?? openAtFirst;
	const groups = useMemo(
		() => exportGroups({ sources, selection, diff: null, openTags, query }),
		[sources, selection, openTags, query],
	);
	return (
		<div className={cn(phone ? "-mx-4" : [INSET_BOX, "overflow-hidden pb-2"])}>
			{rowCount(sources, null) > SEARCH_FROM && (
				<ListBar pinned={false}>
					<ListBar.Search
						value={query}
						onChange={setQuery}
						placeholder="Search playlists and tags"
					/>
				</ListBar>
			)}
			{groups.library.length === 0 ? (
				<EmptyLine className={PAGE_SIDES}>
					{query.trim() === "" ? "No playlists or tags with songs yet" : "Nothing by that name"}
				</EmptyLine>
			) : (
				<ExportList
					groups={groups}
					selection={selection}
					onChoose={onChange}
					openTags={openTags}
					onOpenTags={setOpened}
				/>
			)}
		</div>
	);
}

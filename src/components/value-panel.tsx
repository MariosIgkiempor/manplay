import { Hash, ListMusic, Tag, TextCursorInput } from "lucide-react";
import { useMemo, useState } from "react";
import { LibrarySongs, SongsBar, useListedSongs } from "#/components/library-songs.tsx";
import { EmptyState } from "#/components/page.tsx";
import { Cover } from "#/components/page-header.tsx";
import { PANEL_ART, PanelHeader } from "#/components/panel-header.tsx";
import { SongList } from "#/components/song-list.tsx";
import { SubtagsSwitch } from "#/components/subtags-toggle.tsx";
import { TagEditor } from "#/components/tag-editor.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import type { Track } from "#/lib/api.ts";
import { songFacts } from "#/lib/panel-facts.tsx";
import { useTracks } from "#/lib/queries.ts";
import { useTagPageReach } from "#/lib/tag-page-reach.ts";
import { tagTargetFor } from "#/lib/tag-target.ts";
import { hasSubtags, type TagReach, trackHasTag } from "#/lib/tag-tree.ts";
import { trackHasValue, valueField } from "#/lib/track-fields.ts";
import { useLibraryTags } from "#/lib/use-library-tags.ts";

type ValueTab = "songs" | "metadata";

/**
 * Every song holding one value of a tag field, opened from the Metadata screen. The songs are
 * fixed when the panel opens: editing the value in the metadata tab moves them out of the value
 * but they stay here, so one edit session covers all of them.
 */
export function ValuePanel({ field, value }: { field: string; value: string }) {
	const tracks = useTracks();
	if (!tracks.data) {
		return <EmptyState kind="loading" title="Loading songs…" />;
	}
	return (
		<PinnedValuePanel
			key={`${field}\u0000${value}`}
			field={field}
			value={value}
			all={tracks.data}
		/>
	);
}

function PinnedValuePanel({
	field,
	value,
	all,
}: {
	field: string;
	value: string;
	all: readonly Track[];
}) {
	// Library tags live in the database, so a fresh tag list keeps counts honest after edits.
	const tags = useLibraryTags();
	const [pinnedPaths] = useState(
		() => new Set(all.filter((t) => trackHasValue(t, field, value)).map((t) => t.path)),
	);
	const [tab, setTab] = useState<ValueTab>("songs");
	const isTag = field === "library";
	// A library tag shares its page's choice of listing the songs of its subtags.
	const [reach, setReach] = useTagPageReach(value);
	const tagReach: TagReach = isTag ? reach : "withSubtags";
	const matching = useMemo(
		() =>
			all.filter(
				(t) =>
					pinnedPaths.has(t.path) &&
					(tagReach === "withSubtags" || trackHasTag(t, value, tagReach)),
			),
		[all, pinnedPaths, tagReach, value],
	);
	const showReach = isTag && hasSubtags(tags.data ?? [], value);
	const Icon = isTag ? Tag : Hash;
	const kind = valueField(field)?.one ?? field;
	const target = useMemo(() => {
		const t = tagTargetFor(matching);
		return t?.paths ? { ...t, name: value, kind } : t;
	}, [matching, value, kind]);
	const editable = !isTag && target !== null;
	const listed = useListedSongs({ of: `${field}:${value}`, songs: matching });

	return (
		<div className="space-y-3 pb-8">
			<PanelHeader
				kind={
					<>
						<Icon /> {kind}
					</>
				}
				title={value}
				facts={songFacts(matching)}
				art={
					<Cover tracks={matching} fallback={<Icon className="size-8" />} className={PANEL_ART} />
				}
				tracks={matching}
				plays={listed.shown}
				tabs={
					editable && (
						<Segmented
							value={tab}
							onChange={setTab}
							label={`${kind} view`}
							items={[
								{ value: "songs", label: "Songs", icon: <ListMusic /> },
								{ value: "metadata", label: "Metadata", icon: <TextCursorInput /> },
							]}
						/>
					)
				}
			/>
			{tab === "metadata" && editable ? (
				<TagEditor key={[...pinnedPaths].join("\n")} target={target} embedded />
			) : (
				<div>
					<SongsBar list={listed} pinned={false}>
						{showReach && <SubtagsSwitch reach={reach} onChange={setReach} />}
					</SongsBar>
					<LibrarySongs
						songs={listed.shown}
						empty={listed.noMatch || <EmptyState title="No songs use this yet" />}
					>
						<SongList.Rows />
					</LibrarySongs>
				</div>
			)}
		</div>
	);
}

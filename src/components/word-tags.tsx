import { useState } from "react";
import { TagName } from "#/components/tag-icon.tsx";
import { TagIconButton } from "#/components/tag-icon-picker.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
import type { ExportList, ExportSelection, WordTag } from "#/lib/api.ts";
import { rowKeyOf, rowPath } from "#/lib/export-rows.ts";
import { countOf } from "#/lib/format.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { tagHierarchy } from "#/lib/tag-display.ts";
import { useInTagOrder } from "#/lib/use-library-tags.ts";
import { useExportSources, useWordTags } from "#/lib/use-usb-export.ts";
import { cn } from "#/lib/utils.ts";

/** Tags listed before "Show more". */
const FIRST = 4;

/**
 * The tags exported in words though the library has emoji on in exported names, because they
 * have no icon: each with the lists whose names show it, and its icon to choose right there.
 * Nothing stops the export.
 */
export function WordTags({
	tags,
	lists,
	className,
}: {
	tags: readonly WordTag[];
	/** Every list there is to export, for the names of those that show a tag. */
	lists: readonly ExportList[];
	className?: string;
}) {
	const moveTags = useListMotion();
	const inTagOrder = useInTagOrder();
	const fold = useFold(
		inTagOrder(tags, (tag) => tag.path),
		{ first: FIRST },
	);
	if (tags.length === 0) {
		return null;
	}
	const names = new Map(
		lists.map((list) => [rowKeyOf(list.origin), rowPath({ ...list, label: list.name })]),
	);
	return (
		<section aria-label="Tags exported in words" className={cn("shrink-0 space-y-1", className)}>
			<p className="text-pretty text-warning text-xs">
				{countOf(tags.length, "tag")} without an emoji, exported in words
			</p>
			<ul ref={moveTags} className="space-y-0.5">
				{fold.items.map((tag) => (
					<WordTagRow
						key={tag.id}
						tag={tag}
						usedBy={tag.usedBy.flatMap((origin) => names.get(rowKeyOf(origin)) ?? [])}
					/>
				))}
			</ul>
			<Fold.More fold={fold} />
		</section>
	);
}

/** The notice for an export's choice, where the export has no preview of its own to carry it. */
export function WordTagsFor({ selection }: { selection: ExportSelection }) {
	const tags = useWordTags(selection);
	const { sources } = useExportSources(selection.tagOnly);
	return <WordTags tags={tags} lists={sources?.lists ?? []} />;
}

function WordTagRow({ tag, usedBy }: { tag: WordTag; usedBy: readonly string[] }) {
	const [open, setOpen] = useState(false);
	return (
		<li className="flex min-w-0 items-center gap-2 text-sm">
			<TagIconButton
				tag={{ id: tag.id, name: tagHierarchy(tag.path), icon: null }}
				open={open}
				onOpenChange={setOpen}
				className="max-sm:-ml-3"
			/>
			<TagName name={tag.path} section="pickers" className="shrink-0" />
			{usedBy.length > 0 && (
				<span className="min-w-0 truncate text-muted-foreground text-xs">
					in {usedBy.join(", ")}
				</span>
			)}
		</li>
	);
}

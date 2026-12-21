import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { listTags, type Tag, type TagIcon } from "#/lib/api.ts";
import { isUnknownTag } from "#/lib/smart-rules.ts";
import {
	type TagDisplay,
	type TagSection,
	tagHierarchy,
	useTagDisplays,
} from "#/lib/tag-display.ts";
import { iconsByTag } from "#/lib/tag-icons.ts";
import { TAG_SEP, tagLeaf } from "#/lib/tag-tree.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

/** A tag's icon on its own: its emoji, at the size of the text around it. */
export function TagIconGlyph({ icon, className }: { icon: TagIcon; className?: string }) {
	return (
		<span aria-hidden className={cn("shrink-0 leading-none", className)}>
			{icon.emoji}
		</span>
	);
}

const selectIcons = (tags: Tag[]) => iconsByTag(tags);

/** The icon each tag shows in place of its name, by lower-case path. */
export function useTagIcons(): ReadonlyMap<string, TagIcon> {
	return useQuery({ queryKey: ["tags"], queryFn: listTags, select: selectIcons }).data ?? NONE;
}

const NONE: ReadonlyMap<string, TagIcon> = new Map();

/**
 * A tag where it is named, shown as `section` is set to show tags (`tag-display.ts`): its last
 * level or its whole path, after its icon when it has one, or the icon alone. The whole path is
 * the hint, and what a screen reader says. A phone never shows the icon alone, as nothing hovers
 * there to read the hint. `label` stands for the last level's words when they say more, such as
 * "House (no subtags)".
 */
export function TagName({ section, ...shown }: TagNameProps & { section: TagSection }) {
	return <TagLabel {...shown} display={useTagDisplays()[section]} />;
}

/**
 * A tag in a tree, under the rows of the levels above it: as `section` is set to show tags, but
 * by its last level where that is set to the whole path, as the tree already shows the rest.
 */
export function TagTreeName({ section, ...shown }: TagNameProps & { section: TagSection }) {
	const chosen = useTagDisplays()[section];
	return <TagLabel {...shown} display={chosen === "path" ? "leaf" : chosen} />;
}

interface TagNameProps {
	/** The tag's full path. */
	name: string;
	label?: ReactNode;
	className?: string;
}

function TagLabel({
	name,
	display: chosen,
	label,
	className,
}: TagNameProps & { display: TagDisplay }) {
	const icon = useTagIcons().get(name.toLowerCase());
	const phone = usePhoneLayout();
	if (isUnknownTag(name)) {
		return (
			<span
				className={cn("min-w-0 truncate text-muted-foreground italic", className)}
				data-hint="Not a tag on this device"
			>
				{label ?? "Unknown tag"}
			</span>
		);
	}
	const hierarchy = tagHierarchy(name);
	const display = phone && chosen === "icon" ? "leaf" : chosen;
	if (icon !== undefined && display === "icon") {
		return (
			<span
				role="img"
				aria-label={hierarchy}
				data-hint={hierarchy}
				className={cn("inline-flex shrink-0 items-center", className)}
			>
				<TagIconGlyph icon={icon} />
			</span>
		);
	}
	const parents = name.split(TAG_SEP).slice(0, -1);
	return (
		<span
			data-hint={hierarchy}
			className={cn("inline-flex min-w-0 items-center gap-1.5", className)}
		>
			{icon !== undefined && <TagIconGlyph icon={icon} />}
			<span className="truncate">
				{display === "path" &&
					parents.map((level, i) => (
						// Quieter than the last level in whatever colour the name is in, a lit chip too.
						// biome-ignore lint/suspicious/noArrayIndexKey: levels of one path, in order
						<span key={i} className="opacity-60">
							{level} ›{" "}
						</span>
					))}
				{label ?? tagLeaf(name)}
			</span>
		</span>
	);
}

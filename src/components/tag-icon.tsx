import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { listTags, type Tag, type TagIcon } from "#/lib/api.ts";
import { iconsByTag, symbolOf } from "#/lib/tag-icons.ts";
import { tagLeaf } from "#/lib/tag-tree.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

/** A tag's icon on its own: the symbol, or the emoji at the size of the text around it. */
export function TagIconGlyph({ icon, className }: { icon: TagIcon; className?: string }) {
	const Drawn = symbolOf(icon);
	if (Drawn !== null) {
		return <Drawn aria-hidden className={cn("size-[1.15em] shrink-0", className)} />;
	}
	return (
		<span aria-hidden className={cn("shrink-0 leading-none", className)}>
			{icon.kind === "emoji" ? icon.emoji : null}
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
 * A tag where it is named: its icon when it has one, with the name as the hint and for screen
 * readers, else `label` (its last level unless given). A tag's own page shows both instead, and
 * so does a phone, where nothing hovers to read the hint.
 */
export function TagName({
	name,
	label = tagLeaf(name),
	className,
}: {
	/** The tag's full path. */
	name: string;
	label?: ReactNode;
	className?: string;
}) {
	const icon = useTagIcons().get(name.toLowerCase());
	const phone = usePhoneLayout();
	if (icon === undefined) {
		return <span className={cn("truncate", className)}>{label}</span>;
	}
	if (phone) {
		return (
			<span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
				<TagIconGlyph icon={icon} />
				<span className="truncate">{label}</span>
			</span>
		);
	}
	return (
		<span
			role="img"
			aria-label={name}
			data-hint={name}
			className={cn("inline-flex shrink-0 items-center", className)}
		>
			<TagIconGlyph icon={icon} />
		</span>
	);
}

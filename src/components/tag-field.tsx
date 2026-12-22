import { type ComponentProps, useState } from "react";
import { noTagsText, TagTree, UNDER_FIELD } from "#/components/tag-tree.tsx";
import { Input } from "#/components/ui/input.tsx";
import { closeAfterPress, pickerKey, useOptionCursor } from "#/lib/option-cursor.ts";
import { bestMatch, newTagOption, type TagOption, tagRows } from "#/lib/tag-options.ts";
import type { TagNode } from "#/lib/tag-tree.ts";
import { useLibraryTags } from "#/lib/use-library-tags.ts";
import { cn } from "#/lib/utils.ts";

/**
 * A text field that names a tag, picked from the tree under it or typed. The text may hold more
 * than the tag: `queryOf` finds the part being typed that names one (null: none, and no list), and
 * `withTag` is the text once a tag is picked for it.
 */
export function TagField({
	value,
	onValueChange,
	queryOf,
	withTag,
	offers,
	makesNew,
	className,
	...input
}: Pick<ComponentProps<typeof Input>, "placeholder" | "aria-label" | "className"> & {
	value: string;
	onValueChange: (value: string) => void;
	queryOf: (value: string) => string | null;
	withTag: (name: string) => string;
	offers: (node: TagNode) => boolean;
	/** Whether a name no tag has is offered as a new one. */
	makesNew: boolean;
}) {
	const tags = useLibraryTags().data ?? [];
	const [open, setOpen] = useState(false);
	// The whole tree shows until something is typed, whatever tag the field already names.
	const [typed, setTyped] = useState(false);
	const asked = queryOf(value);
	const query = typed ? (asked ?? "") : "";
	const listed = open && asked !== null;
	const options: TagOption[] = [
		...tagRows(tags, query, offers),
		...(makesNew ? newTagOption(tags, query) : []),
	];
	const cursor = useOptionCursor({
		options,
		start: bestMatch(options, query),
		onPick: (option) => {
			onValueChange(withTag(option.kind === "new" ? option.name : option.node.name));
			setOpen(false);
			setTyped(false);
		},
	});
	return (
		<div className={cn("relative", className)}>
			<Input
				{...cursor.fieldProps(listed)}
				{...input}
				value={value}
				onChange={(e) => {
					onValueChange(e.target.value);
					cursor.restart();
					setTyped(true);
					setOpen(true);
				}}
				onFocus={() => setOpen(true)}
				onClick={() => setOpen(true)}
				onBlur={(e) =>
					closeAfterPress(e.currentTarget, () => {
						setOpen(false);
						setTyped(false);
					})
				}
				onKeyDown={(e) => {
					const key = pickerKey(e);
					if (key?.kind === "escape" && listed) {
						e.stopPropagation();
						setOpen(false);
					} else if (listed) {
						cursor.takeKey(e);
					} else if (key?.kind === "step") {
						setOpen(true);
					}
				}}
				className="h-8"
			/>
			{listed && (
				<TagTree cursor={cursor} className={UNDER_FIELD}>
					{noTagsText(query)}
				</TagTree>
			)}
		</div>
	);
}

import { X } from "lucide-react";
import * as React from "react";
import { type KeyboardEvent, type ReactNode, useId, useState } from "react";
import { useChipDrag, useReorderableChip } from "#/components/tag-combobox.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { noTagsText, TagTree, UNDER_FIELD } from "#/components/tag-tree.tsx";
import { useListMotion } from "#/lib/list-motion.ts";
import { closeAfterPress, pickerKey, useOptionCursor } from "#/lib/option-cursor.ts";
import { placeKey, type Side } from "#/lib/sidebar-order.ts";
import { bestMatch, tagRows } from "#/lib/tag-options.ts";
import type { TagNode } from "#/lib/tag-tree.ts";
import type { TourTarget } from "#/lib/tutorial-script.ts";
import { useLibraryTags } from "#/lib/use-library-tags.ts";
import { cn } from "#/lib/utils.ts";

/** One of the chosen tags, put in order among them by dragging it, a finger too, or with Alt+←/→. */
function TagChip({
	children,
	className,
	...reorder
}: Parameters<typeof useReorderableChip>[0] & { children: ReactNode; className: string }) {
	const reorderable = useReorderableChip({ ...reorder, byTouch: true });
	return (
		<span
			{...reorderable}
			className={cn(
				"inline-flex max-w-full cursor-grab touch-none select-none items-center gap-0.5 rounded-md py-0.5 pr-0.5 pl-2 text-sm outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11 max-sm:rounded-full max-sm:py-0 max-sm:pl-3.5",
				className,
			)}
		>
			{children}
		</span>
	);
}

/** A chip's own button, as big as a finger needs on a phone. */
export const CHIP_BUTTON =
	"max-sm:grid max-sm:size-11 max-sm:place-items-center max-sm:rounded-full max-sm:p-0 max-sm:[&_svg]:size-4";

/**
 * Tags of the library picked from their tree, which typing narrows, as chips in the order they
 * count in. The chosen ones are ticked in the tree; picked again, they come off.
 */
export function TagPicker({
	chosen,
	onChange,
	offers,
	join,
	chipClass,
	chipAction,
	listAfterPick,
	autoFocus,
	tour,
}: {
	chosen: readonly string[];
	onChange: (chosen: readonly string[]) => void;
	/** Whether a tag of the tree can be picked. */
	offers: (node: TagNode) => boolean;
	/** What is read between two tags: "and". */
	join: string;
	chipClass: string;
	/** A button of a chip's own, before the one that removes it. */
	chipAction?: (name: string) => ReactNode;
	/** Closed where the list lies over something needed once a tag is picked. */
	listAfterPick: "open" | "closed";
	autoFocus: boolean;
	/** The tutorial's name for a tag's row, on the tags it can point at. */
	tour?: (tag: TagNode) => TourTarget | undefined;
}) {
	const tags = useLibraryTags().data ?? [];
	const [text, setText] = useState("");
	const [open, setOpen] = useState(false);
	const sameTag = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
	const isChosen = (name: string) => chosen.some((t) => sameTag(t, name));
	const remove = (name: string) => onChange(chosen.filter((t) => !sameTag(t, name)));
	const options = tagRows(tags, text, offers);
	const cursor = useOptionCursor({
		options,
		start: bestMatch(options, text),
		onPick: ({ node }) => {
			if (isChosen(node.name)) {
				remove(node.name);
			} else {
				onChange([...chosen, node.name]);
			}
			setText("");
			setOpen(listAfterPick === "open");
		},
	});
	const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
		const key = pickerKey(e);
		if (key?.kind === "step" || (key?.kind === "pick" && open)) {
			setOpen(true);
			cursor.takeKey(e);
		} else if (e.key === "Backspace" && text === "" && chosen.length > 0) {
			remove(chosen[chosen.length - 1] ?? "");
		} else if (key?.kind === "escape" && open) {
			e.stopPropagation();
			setOpen(false);
		}
	};
	const chipField = useId();
	const { shown, carriedName } = useChipDrag(chipField, chosen);
	const place = (moved: string, target: string, side: Side) =>
		onChange(placeKey(chosen, moved, target, side));
	const nudge = (name: string, step: number) => {
		const target = chosen[chosen.indexOf(name) + step];
		if (target !== undefined) {
			place(name, target, step < 0 ? "before" : "after");
		}
	};
	const moveChips = useListMotion();
	return (
		<div className="relative">
			<div
				ref={moveChips}
				className="flex min-h-8 flex-wrap items-center gap-1 rounded-lg border border-input px-1.5 py-1 max-sm:min-h-11 max-sm:bg-well focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30"
			>
				{shown.map((name, i) => (
					<React.Fragment key={name}>
						{i > 0 && <span className="px-0.5 text-muted-foreground text-xs">{join}</span>}
						<TagChip
							name={name}
							field={chipField}
							order={shown}
							carried={carriedName === name}
							className={chipClass}
							onPlace={place}
							onNudge={(step) => nudge(name, step)}
						>
							<TagName name={name} section="rules" className="min-w-0" />
							{chipAction?.(name)}
							<button
								type="button"
								onClick={() => remove(name)}
								aria-label={`Remove ${name}`}
								className={cn(
									"rounded p-0.5 opacity-60 hover:bg-foreground/10 hover:opacity-100",
									CHIP_BUTTON,
								)}
							>
								<X className="size-3" />
							</button>
						</TagChip>
					</React.Fragment>
				))}
				<input
					{...cursor.fieldProps(open)}
					aria-label="Tags"
					// biome-ignore lint/a11y/noAutofocus: just added, to pick its tags
					autoFocus={autoFocus}
					value={text}
					placeholder={chosen.length === 0 ? "Search your tags" : "Add a tag"}
					onChange={(e) => {
						setText(e.target.value);
						cursor.restart();
						setOpen(true);
					}}
					onFocus={() => setOpen(true)}
					onClick={() => setOpen(true)}
					onBlur={(e) => closeAfterPress(e.currentTarget, () => setOpen(false))}
					onKeyDown={onKeyDown}
					className="h-6 min-w-24 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground max-sm:h-11"
				/>
			</div>
			{open && (
				<TagTree
					cursor={cursor}
					isOn={isChosen}
					className={UNDER_FIELD}
					{...(tour === undefined ? {} : { tour })}
				>
					{noTagsText(text)}
				</TagTree>
			)}
		</div>
	);
}

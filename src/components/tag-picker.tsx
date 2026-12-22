import { X } from "lucide-react";
import * as React from "react";
import { type KeyboardEvent, type ReactNode, useId, useState } from "react";
import { useChipDrag, useReorderableChip } from "#/components/tag-combobox.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { foldText } from "#/lib/compare-text.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { placeKey, type Side } from "#/lib/sidebar-order.ts";
import { cn } from "#/lib/utils.ts";

/** One of the chosen tags, put in order among them by dragging it or with Alt+←/→. */
function TagChip({
	children,
	className,
	...reorder
}: Parameters<typeof useReorderableChip>[0] & { children: ReactNode; className: string }) {
	const reorderable = useReorderableChip(reorder);
	return (
		<span
			{...reorderable}
			className={cn(
				"inline-flex max-w-full cursor-grab items-center gap-0.5 rounded-md py-0.5 pr-0.5 pl-2 text-sm outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11 max-sm:rounded-full max-sm:py-0 max-sm:pl-3.5",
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

const MAX_MATCHES = 8;
const ARROWS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

/** A tag the picker offers, by path; with how many songs it has where that helps to choose. */
export interface OfferedTag {
	name: string;
	trackCount?: number;
}

/**
 * Tags of the library picked by typing part of their name, as chips in the order they count in.
 * Only tags in `offered` can be picked.
 */
export function TagPicker({
	chosen,
	onChange,
	offered,
	join,
	chipClass,
	chipAction,
	listAfterPick,
	autoFocus,
}: {
	chosen: readonly string[];
	onChange: (chosen: readonly string[]) => void;
	offered: readonly OfferedTag[];
	/** What is read between two tags: "and". */
	join: string;
	chipClass: string;
	/** A button of a chip's own, before the one that removes it. */
	chipAction?: (name: string) => ReactNode;
	/** Closed where the list lies over something needed once a tag is picked. */
	listAfterPick: "open" | "closed";
	autoFocus: boolean;
}) {
	const listId = useId();
	const [text, setText] = useState("");
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);
	const needle = foldText(text.trim());
	const taken = new Set(chosen.map((t) => t.toLowerCase()));
	const matches = offered
		.filter((t) => !taken.has(t.name.toLowerCase()))
		.filter((t) => needle === "" || foldText(t.name).includes(needle))
		.slice(0, MAX_MATCHES);
	const add = (tag: OfferedTag | undefined) => {
		if (tag === undefined) {
			return;
		}
		onChange([...chosen, tag.name]);
		setText("");
		setActive(0);
		setOpen(listAfterPick === "open");
	};
	const remove = (name: string) => onChange(chosen.filter((t) => t !== name));
	const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
		const arrow = ARROWS[e.key];
		if (arrow !== undefined) {
			e.preventDefault();
			setOpen(true);
			setActive((i) => (matches.length === 0 ? 0 : (i + arrow + matches.length) % matches.length));
		} else if (e.key === "Enter" && open) {
			e.preventDefault();
			add(matches[active]);
		} else if (e.key === "Backspace" && text === "" && chosen.length > 0) {
			remove(chosen[chosen.length - 1] ?? "");
		} else if (e.key === "Escape" && open) {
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
					role="combobox"
					aria-expanded={open}
					aria-controls={listId}
					aria-autocomplete="list"
					aria-label="Tags"
					// biome-ignore lint/a11y/noAutofocus: just added, to pick its tags
					autoFocus={autoFocus}
					value={text}
					placeholder={chosen.length === 0 ? "Search your tags" : "Add a tag"}
					onChange={(e) => {
						setText(e.target.value);
						setActive(0);
						setOpen(true);
					}}
					onFocus={() => setOpen(true)}
					onClick={() => setOpen(true)}
					onBlur={() => setOpen(false)}
					onKeyDown={onKeyDown}
					className="h-6 min-w-24 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground max-sm:h-9"
				/>
			</div>
			{open && (
				<div
					id={listId}
					role="listbox"
					className="card-surface absolute inset-x-0 top-full z-20 mt-1 p-1"
				>
					{matches.map((t, i) => (
						<div
							key={t.name}
							role="option"
							tabIndex={-1}
							aria-selected={i === active}
							// Keeps focus in the input, for the next pick.
							onMouseDown={(e) => {
								e.preventDefault();
								add(t);
							}}
							onMouseEnter={() => setActive(i)}
							className={cn(
								"flex cursor-pointer items-center gap-3 rounded-md px-2 py-1 text-sm max-sm:min-h-11",
								i === active && "bg-muted",
							)}
						>
							<TagName name={t.name} section="pickers" className="min-w-0" />
							{t.trackCount !== undefined && (
								<span className="ml-auto shrink-0 text-muted-foreground text-xs tabular-nums">
									{t.trackCount.toLocaleString()}
								</span>
							)}
						</div>
					))}
					{matches.length === 0 && (
						<p className="px-2 py-1 text-muted-foreground text-sm">
							{needle === "" ? "Every tag is already here." : `No tag contains “${text.trim()}”.`}
						</p>
					)}
				</div>
			)}
		</div>
	);
}

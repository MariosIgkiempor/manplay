import { ListTree } from "lucide-react";
import { useId } from "react";
import { ChoicePill, type PillSide } from "#/components/ui/choice-pill.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { SegmentedPill } from "#/components/view-toggle.tsx";
import type { TagReach } from "#/lib/tag-tree.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

const flip = (reach: TagReach): TagReach => (reach === "withSubtags" ? "tagOnly" : "withSubtags");

/** What a press does, for the hint and for screen readers. */
function reachHint(reach: TagReach): string {
	return reach === "withSubtags"
		? "Includes the songs of its subtags. Press to leave them out"
		: "Only songs with exactly this tag. Press to include its subtags";
}

/**
 * A small button on a tag chip or row: lit while the tag includes the songs of its subtags, quiet
 * while it stands for its own songs only.
 */
export function SubtagsButton({
	tag,
	reach,
	onChange,
	className,
}: {
	tag: string;
	reach: TagReach;
	onChange: (reach: TagReach) => void;
	className?: string;
}) {
	return (
		<button
			type="button"
			aria-pressed={reach === "withSubtags"}
			aria-label={`Include subtags of ${tag}`}
			data-hint={reachHint(reach)}
			// Keeps the focus where it was, as the chips' remove buttons do.
			onMouseDown={(e) => e.preventDefault()}
			onClick={(e) => {
				e.stopPropagation();
				onChange(flip(reach));
			}}
			className={cn(
				"touch-target rounded p-0.5 hover:bg-foreground/10",
				reach === "withSubtags" ? "opacity-80 hover:opacity-100" : "opacity-35 hover:opacity-70",
				className,
			)}
		>
			<ListTree className="size-3" />
		</button>
	);
}

const REACH_SIDES: readonly PillSide<TagReach>[] = [
	{ value: "withSubtags", label: "With subtags" },
	{ value: "tagOnly", label: "No subtags" },
];

/** Which of a tag's two playlists shows: "Group by" folders make one for each reach. */
export function SubtagsChoice({
	reach,
	onChange,
}: {
	reach: TagReach;
	onChange: (reach: TagReach) => void;
}) {
	return usePhoneLayout() ? (
		<SegmentedPill label="Subtags" value={reach} onChange={onChange} items={REACH_SIDES} />
	) : (
		<ChoicePill label="Subtags" value={reach} onChange={onChange} sides={REACH_SIDES} />
	);
}

/** A labelled switch for a page or panel showing one tag's songs. */
export function SubtagsSwitch({
	reach,
	onChange,
}: {
	reach: TagReach;
	onChange: (reach: TagReach) => void;
}) {
	const id = useId();
	return (
		<span className="inline-flex items-center gap-2 text-muted-foreground text-xs">
			<Switch
				id={id}
				label="Include subtags"
				checked={reach === "withSubtags"}
				onChange={(on) => onChange(on ? "withSubtags" : "tagOnly")}
			/>
			<label htmlFor={id} className="cursor-pointer">
				Include subtags
			</label>
		</span>
	);
}

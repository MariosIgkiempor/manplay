import { type ReactNode, useState } from "react";
import { Button } from "#/components/ui/button.tsx";
import { type Folded, type FoldPlan, folded } from "#/lib/fold.ts";
import { cn } from "#/lib/utils.ts";

/** A folded list: the items to show now, how many wait, and the press that shows more. */
export interface FoldState<T> extends Folded {
	items: readonly T[];
	more: () => void;
	/** "Show more" was pressed: `less` folds the list back to its first few. */
	opened: boolean;
	less: () => void;
}

/** Folds `items` by `plan`, for a list whose rows and "Show more" sit in markup of its own. */
export function useFold<T>(items: readonly T[], plan: FoldPlan): FoldState<T> {
	const [presses, setPresses] = useState(0);
	const counts = folded(items.length, plan, presses);
	return {
		...counts,
		items: items.slice(0, counts.shown),
		more: () => setPresses((n) => n + 1),
		opened: presses > 0,
		less: () => setPresses(0),
	};
}

/** How the press counts what it shows: "Show 24 more", "Show 14 older", "Show all 200". */
type FoldWord = "more" | "older" | "all";

function FoldMore<T>({
	fold,
	word = "more",
	className,
}: {
	fold: FoldState<T>;
	word?: FoldWord | undefined;
	className?: string;
}) {
	if (fold.hidden === 0) {
		return null;
	}
	const total = (fold.shown + fold.hidden).toLocaleString();
	return (
		<Button
			variant="ghost"
			size="xs"
			className={cn("-ml-2 text-primary", className)}
			onClick={fold.more}
		>
			{word === "all" ? `Show all ${total}` : `Show ${fold.next.toLocaleString()} ${word}`}
		</Button>
	);
}

/** "Show less", once "Show more" was pressed: folds the list back to its first few. */
function FoldLess<T>({ fold, className }: { fold: FoldState<T>; className?: string }) {
	if (!fold.opened) {
		return null;
	}
	return (
		<Button
			variant="ghost"
			size="xs"
			className={cn("-ml-2 text-primary", className)}
			onClick={fold.less}
		>
			Show less
		</Button>
	);
}

/**
 * The first few of a long list, then a press that shows the rest, or the next `page` of it.
 * `children` draws one item. Where the press must sit in markup of its own (an `li` in a list),
 * use `useFold` and `Fold.More`.
 */
export function Fold<T>({
	items,
	first,
	page,
	word,
	children,
}: FoldPlan & {
	items: readonly T[];
	word?: FoldWord | undefined;
	children: (item: T, index: number) => ReactNode;
}) {
	const fold = useFold(items, { first, page });
	return (
		<>
			{fold.items.map(children)}
			<FoldMore fold={fold} word={word} />
		</>
	);
}

Fold.More = FoldMore;
Fold.Less = FoldLess;

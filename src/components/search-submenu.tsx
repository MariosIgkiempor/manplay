import { MenuItem, MenuSub, MenuSubTrigger } from "@ui-sdk/react/menu";
import { Check, ChevronRight, Plus } from "lucide-react";
import { type ComponentType, useCallback, useRef, useState } from "react";
import { SubmenuPopup } from "#/components/ui/popup.tsx";
import { foldText } from "#/lib/compare-text.ts";
import { menuItem, popup, submenuTrigger } from "#/lib/menu-styles.ts";

export interface SearchItem {
	name: string;
	count: number;
	/** Already applied to everything the menu acts on. */
	checked: boolean;
	/** Nesting level; shown indented with `label` while nothing is typed. */
	depth?: number;
	/** Short name for the nested view (defaults to `name`). */
	label?: string;
}

interface Props {
	label: string;
	icon: ComponentType<{ className?: string }>;
	items: readonly SearchItem[];
	placeholder: string;
	emptyHint: string;
	/** Called with an existing item's name, or a new name to create. The menu stays open. */
	onPick: (name: string, isNew: boolean) => void;
	/** Called with a ticked item's name to take it off again; without it, picking only adds. */
	onUnpick?: (name: string) => void;
	/** Draws an item's name: `nested` while nothing is typed, under its parent. Plain words without. */
	itemName?: ComponentType<{ item: SearchItem; nested: boolean }>;
}

function PlainName({ item, nested }: { item: SearchItem; nested: boolean }) {
	return <span data-hint={item.name}>{nested ? (item.label ?? item.name) : item.name}</span>;
}

/**
 * Context-menu submenu with a search box: type to filter existing items or create a new one.
 * Picking a ticked item takes it off again (with `onUnpick`). Picking never closes the menu, so
 * several items can be applied in a row.
 */
export function SearchSubmenu({
	label,
	icon: Icon,
	items,
	placeholder,
	emptyHint,
	onPick,
	onUnpick,
	itemName: ItemName = PlainName,
}: Props) {
	const [query, setQuery] = useState("");
	// Names toggled during this menu session show their tick (or lose it) straight away, before
	// the lists are read again.
	const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
	const isChecked = (item: SearchItem) => toggled.get(item.name.toLowerCase()) ?? item.checked;
	const input = useRef<HTMLInputElement>(null);
	// The submenu's content mounts as it opens; the field takes focus a frame later. Stable, so a
	// re-render does not pull focus back from an item the arrow keys moved to.
	const focusOnMount = useCallback((element: HTMLInputElement | null) => {
		input.current = element;
		if (element) {
			requestAnimationFrame(() => element.focus());
		}
	}, []);

	const q = query.trim();
	const lower = q.toLowerCase();
	const matches = items.filter((t) => foldText(t.name).includes(foldText(q)));
	const exact = items.find((t) => t.name.toLowerCase() === lower);

	const settle = (name: string, checked: boolean) => {
		setToggled((prev) => new Map(prev).set(name.toLowerCase(), checked));
		setQuery("");
		input.current?.focus();
	};
	const create = (name: string) => {
		onPick(name, true);
		settle(name, true);
	};
	const toggle = (item: SearchItem) => {
		if (onUnpick && isChecked(item)) {
			onUnpick(item.name);
			settle(item.name, false);
		} else {
			onPick(item.name, false);
			settle(item.name, true);
		}
	};
	const onEnter = () => {
		const target = exact ?? matches[0];
		if (target) {
			toggle(target);
		} else if (q !== "") {
			create(q);
		}
	};

	return (
		<MenuSub
			onOpenChange={(open) => {
				if (!open) {
					setQuery("");
					setToggled(new Map());
				}
			}}
		>
			<MenuSubTrigger className={`${submenuTrigger} w-full justify-between`}>
				<span className="flex items-center gap-2">
					<Icon className="size-4" /> {label}
				</span>
				<ChevronRight className="size-4" />
			</MenuSubTrigger>
			<SubmenuPopup className={`${popup} w-56`}>
				<input
					ref={focusOnMount}
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					onKeyDown={(e) => {
						// Typing must not trigger the menu's own typeahead / navigation.
						if (e.key !== "Escape" && e.key !== "ArrowDown" && e.key !== "ArrowUp") {
							e.stopPropagation();
						}
						if (e.key === "Enter") {
							e.preventDefault();
							onEnter();
						}
					}}
					placeholder={placeholder}
					aria-label={placeholder}
					className="mb-1 h-8 w-full rounded-md border bg-background px-2 text-sm outline-none focus-visible:border-ring"
				/>
				<div className="max-h-64 overflow-y-auto">
					{matches.map((t) => (
						<MenuItem
							key={t.name}
							className={menuItem}
							closeOnSelect={false}
							onSelect={() => toggle(t)}
						>
							<span className="flex size-4 items-center justify-center">
								{isChecked(t) && <Check className="size-4 text-primary" />}
							</span>
							<span
								className="flex min-w-0 flex-1 truncate"
								style={q === "" && t.depth ? { paddingLeft: `${t.depth * 12}px` } : undefined}
							>
								<ItemName item={t} nested={q === ""} />
							</span>
							<span className="text-muted-foreground text-xs">{t.count}</span>
						</MenuItem>
					))}
					{q !== "" && !exact && (
						<MenuItem className={menuItem} closeOnSelect={false} onSelect={() => create(q)}>
							<Plus className="size-4 text-primary" />
							<span className="truncate">Create “{q}”</span>
						</MenuItem>
					)}
					{items.length === 0 && q === "" && (
						<div className="px-2 py-1.5 text-muted-foreground">{emptyHint}</div>
					)}
				</div>
			</SubmenuPopup>
		</MenuSub>
	);
}

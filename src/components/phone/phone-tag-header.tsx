import { Link } from "@tanstack/react-router";
import { ListTree, Plus, SmilePlus } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import type { HeaderMenuEntry } from "#/components/header-menu.tsx";
import { RowMenu } from "#/components/menu.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { BottomSheet, SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { TagTile, usePhoneTagMenu } from "#/components/phone/phone-tags.tsx";
import { CHIP, CHIP_OFF } from "#/components/phone/tag-chip.tsx";
import { TagIconGlyph } from "#/components/tag-icon.tsx";
import { TagIconChoices } from "#/components/tag-icon-picker.tsx";
import type { Tag } from "#/lib/api.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { usePageEdit } from "#/lib/page-edit.ts";
import { canDraw } from "#/lib/tag-icons.ts";
import { buildTagTree, type TagNode, type TagReach, tagLeaf } from "#/lib/tag-tree.ts";
import { cn } from "#/lib/utils.ts";

function findNode(nodes: readonly TagNode[], name: string): TagNode | undefined {
	const key = name.toLowerCase();
	for (const n of nodes) {
		const found = n.name.toLowerCase() === key ? n : findNode(n.children, name);
		if (found) {
			return found;
		}
	}
	return undefined;
}

/**
 * The parts of a tag page's header a phone draws its own way: the tag it is under among its
 * figures, its icon only when it has one, its subtags as one row of chips, and the rest in `⋯`.
 * Render `sheets` once.
 */
export function usePhoneTagHeader({
	name,
	tag,
	parent,
	hasSubtags,
	reach,
	onReach,
}: {
	name: string;
	/** Its own row; null for a level that is only there for its subtags. */
	tag: Tag | null;
	parent: string | undefined;
	hasSubtags: boolean;
	reach: TagReach;
	onReach: (reach: TagReach) => void;
}) {
	const menu = usePhoneTagMenu();
	const moveChips = useListMotion();
	const [choosingIcon, setChoosingIcon] = useState(false);
	usePageEdit(tag && { kind: "tag", id: tag.id }, "icon", () => setChoosingIcon(true));
	const node = useMemo(
		() => findNode(buildTagTree((menu.tags.data ?? []).filter((t) => !t.hidden)), name),
		[menu.tags.data, name],
	);
	const icon = tag !== null && canDraw(tag.icon) ? tag.icon : null;
	const entries: HeaderMenuEntry[] = [
		hasSubtags && {
			label: "Include subtags",
			icon: <ListTree />,
			checked: reach === "withSubtags",
			onSelect: () => onReach(reach === "withSubtags" ? "tagOnly" : "withSubtags"),
		},
		node && {
			label: `New tag in ${node.label}`,
			icon: <Plus />,
			onSelect: () => menu.nameNew(node),
		},
		tag && {
			label: icon ? "Change icon…" : "Icon…",
			icon: <SmilePlus />,
			onSelect: () => setChoosingIcon(true),
		},
	];
	const subtags: ReactNode = node && node.children.length > 0 && (
		<nav
			ref={moveChips}
			aria-label="Subtags"
			// One row, however many there are, running off the screen's edge.
			className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar"
		>
			{node.children.map((n) => (
				<RowMenu
					key={n.name}
					label={n.label}
					items={menu.entries(n)}
					sheetHead={<SheetHead art={<TagTile name={n.name} />} title={n.label} />}
					className="shrink-0"
				>
					<Link
						to="/tags/$"
						params={{ _splat: n.name }}
						draggable={false}
						className={cn(CHIP, CHIP_OFF, "select-none")}
					>
						{n.label}
						<span className="text-muted-foreground tabular-nums">
							{menu.counted(n).trackCount.toLocaleString()}
						</span>
					</Link>
				</RowMenu>
			))}
		</nav>
	);
	return {
		entries,
		subtags,
		icon: icon && <TagIconGlyph icon={icon} className="text-2xl [&.lucide]:size-6" />,
		parent: parent !== undefined && (
			<Link
				to="/tags/$"
				params={{ _splat: parent }}
				className="touch-target text-primary outline-none active:opacity-50 focus-visible:underline"
			>
				{tagLeaf(parent)}
			</Link>
		),
		sheets: (
			<>
				{menu.error != null && <ErrorLine className="px-4 py-3">{String(menu.error)}</ErrorLine>}
				{menu.dialogs}
				{tag && (
					<BottomSheet open={choosingIcon} label="Icon" onClose={() => setChoosingIcon(false)}>
						<SheetHead title="Icon">Shown in place of the name.</SheetHead>
						<div className="space-y-3 px-5 pt-4">
							<TagIconChoices tag={tag} onSaved={() => setChoosingIcon(false)} />
						</div>
					</BottomSheet>
				)}
			</>
		),
	};
}

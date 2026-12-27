import { Plus, Tag } from "lucide-react";
import * as React from "react";
import { useMemo } from "react";
import { ScopeMark } from "#/components/item-sharing.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import type { MenuEntry } from "#/components/menu.tsx";
import { EmptyState, Page } from "#/components/page.tsx";
import { HiddenRow, PhoneListRow, PhoneListSection } from "#/components/phone/phone-list.tsx";
import { TagMark } from "#/components/tag-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useListMotion } from "#/lib/list-motion.ts";
import { openTagKey, setTagOpen, useOpenTags } from "#/lib/open-tags.ts";
import { askName } from "#/lib/phone-name.ts";
import { buildTagTree, parseTagLeaf, type TagNode } from "#/lib/tag-tree.ts";
import { useTagMenu } from "#/lib/use-tag-menu.tsx";
import { cn } from "#/lib/utils.ts";

/** A tag's icon on a tile, or the mark every tag shares; `small` in a tree's rows. */
export function TagTile({ name, small = false }: { name: string; small?: boolean }) {
	return (
		<span
			className={cn(
				"grid shrink-0 place-items-center rounded-md bg-foreground/[0.06] text-muted-foreground",
				small ? "size-9 text-base [&_svg]:size-4" : "size-12 text-xl [&_svg]:size-5",
			)}
		>
			<TagMark name={name} />
		</span>
	);
}

type PhoneTagMenu = ReturnType<typeof usePhoneTagMenu>;

/** Tags as a tree's rows: each opens its page, and its chevron shows its subtags under it. */
function TagRows({
	nodes,
	depth,
	open,
	menu,
}: {
	nodes: readonly TagNode[];
	depth: number;
	open: ReadonlySet<string>;
	menu: PhoneTagMenu;
}) {
	return nodes.map((n) => {
		const unfolded = open.has(openTagKey(n.name));
		return (
			<React.Fragment key={openTagKey(n.name)}>
				<PhoneListRow
					link={{ to: "/tags/$", params: { _splat: n.name } }}
					tree={{
						depth,
						fold:
							n.children.length === 0
								? null
								: { open: unfolded, onToggle: () => setTagOpen(n.name, !unfolded) },
					}}
					art={<TagTile name={n.name} small />}
					name={n.label}
					mark={<ScopeMark scope={n.scope} held={n.held} />}
					count={menu.counted(n).trackCount}
					entries={menu.entries(n)}
				/>
				{unfolded && <TagRows nodes={n.children} depth={depth + 1} open={open} menu={menu} />}
			</React.Fragment>
		);
	});
}

/**
 * What a phone does with tags wherever it shows them, the Tags tab and a tag's own page: the rows
 * of a tag's menu, with a new subtag, and asking for a name. Render `dialogs` once.
 */
export function usePhoneTagMenu() {
	const menu = useTagMenu({
		paints: false,
		onRename: (n) =>
			askName({
				title: "Rename tag",
				initial: n.label,
				parse: parseTagLeaf,
				onName: (leaf) => menu.rename(n, leaf),
			}),
	});
	const nameNew = (parent?: TagNode) =>
		askName({
			title: parent ? `New tag in ${parent.label}` : "New tag",
			tour: "tag-name",
			scoped: true,
			parse: parseTagLeaf,
			onName: (leaf, scope) => menu.create(leaf, scope, parent?.name),
		});
	/** A level that is only there for its subtags has no count of its own. */
	const counted = (n: TagNode): TagNode =>
		n.id === null ? { ...n, trackCount: menu.songsWith(n.name).length } : n;
	const entries = (n: TagNode): MenuEntry[] => {
		const [play, ...rest] = menu.entries(counted(n));
		return [
			play,
			{ label: `New tag in ${n.label}`, icon: <Plus />, onSelect: () => nameNew(n) },
			...rest,
		];
	};
	return {
		tags: menu.tags,
		unhide: menu.unhide,
		counted,
		entries,
		nameNew,
		dialogs: menu.dialogs,
	};
}

/** The phone's Tags tab: the tags as a tree, unfolded in place; each opens its page. */
export function PhoneTags() {
	const menu = usePhoneTagMenu();
	const list = useListMotion();
	const open = useOpenTags();
	const hidden = useMemo(() => (menu.tags.data ?? []).filter((t) => t.hidden), [menu.tags.data]);
	return (
		<Page
			title="Tags"
			action={{
				label: "New tag",
				icon: <Plus />,
				tour: "tag-add",
				onSelect: () => menu.nameNew(),
			}}
		>
			<Loaded queries={[menu.tags]} what="your tags" placeholder={<ListPlaceholder rows={6} />}>
				{(tags) => {
					const tree = buildTagTree(tags.filter((t) => !t.hidden));
					return (
						<div ref={list}>
							{tree.length === 0 ? (
								<EmptyState
									icon={<Tag />}
									title="No tags yet"
									action={<Button onClick={() => menu.nameNew()}>New tag</Button>}
								/>
							) : (
								<PhoneListSection label="Tags" titled={false}>
									<TagRows nodes={tree} depth={0} open={open} menu={menu} />
								</PhoneListSection>
							)}
							<HiddenRow
								what="tags"
								items={hidden.map((t) => ({
									name: t.name,
									onShow: () =>
										menu.unhide({
											kind: "tag",
											id: t.id,
											name: t.name,
											scope: t.scope ?? "shared",
										}),
								}))}
							/>
						</div>
					);
				}}
			</Loaded>
			{menu.dialogs}
		</Page>
	);
}

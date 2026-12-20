import { Plus, Tag as TagMark } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { ScopeMark } from "#/components/item-sharing.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import type { MenuEntry } from "#/components/menu.tsx";
import { EmptyState, ErrorLine, Page } from "#/components/page.tsx";
import { type NameAsk, NameSheet } from "#/components/phone/name-sheet.tsx";
import { RoundButton } from "#/components/phone/phone-buttons.tsx";
import { HiddenRow, PhoneListRow, PhoneListSection } from "#/components/phone/phone-list.tsx";
import { TagIconGlyph, useTagIcons } from "#/components/tag-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { buildTagTree, type TagNode } from "#/lib/tag-tree.ts";
import { parseTagLeaf, useTagMenu } from "#/lib/use-tag-menu.tsx";

/** A tag's icon on a tile, or the mark every tag shares. */
export function TagTile({ name }: { name: string }) {
	const icon = useTagIcons().get(name.toLowerCase());
	return (
		<span className="grid size-12 shrink-0 place-items-center rounded-md bg-foreground/[0.06] text-xl text-muted-foreground [&_svg]:size-5">
			{icon ? <TagIconGlyph icon={icon} /> : <TagMark aria-hidden="true" />}
		</span>
	);
}

/**
 * What a phone does with tags wherever it shows them, the Tags tab and a tag's own page: the rows
 * of a tag's menu, with a new subtag, and the sheet that asks for a name. Render `sheets` once.
 */
export function usePhoneTagMenu() {
	const [asking, setAsking] = useState<NameAsk | null>(null);
	const menu = useTagMenu({
		paints: false,
		onRename: (n) =>
			setAsking({
				title: "Rename tag",
				initial: n.label,
				parse: parseTagLeaf,
				onName: (leaf) => menu.rename(n, leaf),
			}),
	});
	const nameNew = (parent?: TagNode) =>
		setAsking({
			title: parent ? `New tag in ${parent.label}` : "New tag",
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
	const sheets: ReactNode = (
		<>
			<NameSheet ask={asking} onClose={() => setAsking(null)} />
			{menu.dialogs}
		</>
	);
	return {
		tags: menu.tags,
		error: menu.error,
		unhide: menu.unhide,
		counted,
		entries,
		nameNew,
		sheets,
	};
}

/** The phone's Tags tab: the tags at the top of the tree; each opens its page, with its subtags. */
export function PhoneTags() {
	const menu = usePhoneTagMenu();
	const list = useListMotion();
	const hidden = useMemo(() => (menu.tags.data ?? []).filter((t) => t.hidden), [menu.tags.data]);
	return (
		<Page
			title="Tags"
			actions={
				<RoundButton label="New tag" onPress={() => menu.nameNew()}>
					<Plus />
				</RoundButton>
			}
		>
			{menu.error != null && (
				<ErrorLine className={`${PAGE_SIDES} py-3`}>{String(menu.error)}</ErrorLine>
			)}
			<Loaded queries={[menu.tags]} what="your tags" placeholder={<ListPlaceholder rows={6} />}>
				{(tags) => {
					const tree = buildTagTree(tags.filter((t) => !t.hidden));
					return (
						<div ref={list}>
							{tree.length === 0 ? (
								<EmptyState
									icon={<TagMark />}
									title="No tags yet"
									action={<Button onClick={() => menu.nameNew()}>New tag</Button>}
								>
									Make one, then hold a song in the Library to tag it.
								</EmptyState>
							) : (
								<PhoneListSection label="Tags" titled={false}>
									{tree.map((n) => (
										<PhoneListRow
											key={n.name.toLowerCase()}
											link={{ to: "/tags/$", params: { _splat: n.name } }}
											art={<TagTile name={n.name} />}
											name={n.label}
											mark={<ScopeMark scope={n.scope} held={n.held} />}
											facts={n.children.map((c) => c.label).join(", ")}
											count={menu.counted(n).trackCount}
											entries={menu.entries(n)}
										/>
									))}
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
			{menu.sheets}
		</Page>
	);
}

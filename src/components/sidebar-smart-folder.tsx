import { Link } from "@tanstack/react-router";
import { Popover } from "@ui-sdk/react/popover";
import { Folder, Layers, Tag } from "lucide-react";
import * as React from "react";
import { type ReactNode, useState } from "react";
import { GroupByForm } from "#/components/group-by-form.tsx";
import { InlineInput } from "#/components/inline-edit.tsx";
import { ScopeMark } from "#/components/item-sharing.tsx";
import { type MenuEntry, RowMenu } from "#/components/menu.tsx";
import { DropRow } from "#/components/sidebar-drop-row.tsx";
import { FoldButton } from "#/components/sidebar-parts.tsx";
import {
	childPad,
	listRow,
	pageRow,
	rowBase,
	rowClass,
	usePerformedList,
} from "#/components/sidebar-row.ts";
import { TagMark, TagWords } from "#/components/tag-icon.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import { setSmartFoldOpen, useOpenSmartFolds } from "#/lib/open-smart-folds.ts";
import { parseFolderName, smartFolderEntries } from "#/lib/smart-folder-entries.tsx";
import { type SmartFolderRowNode, type SmartGroupRowNode, smartFoldKey } from "#/lib/smart-rows.ts";
import {
	useDeleteSmartFolder,
	useRenameSmartFolder,
	useSetSmartFolderGroupBy,
} from "#/lib/use-smart.ts";
import type { useSmartDrops } from "#/lib/use-smart-drops.ts";
import { cn } from "#/lib/utils.ts";

/**
 * The mark of a folder someone made, of one that groups by tags, and of a group in one, which is
 * its tag's.
 */
export function smartFoldIcon(node: SmartFolderRowNode | SmartGroupRowNode): ReactNode {
	if (node.type === "group") {
		const part = node.nameParts.find((p) => "tag" in p);
		return part === undefined ? <Tag /> : <TagMark name={part.tag} />;
	}
	return node.kind.kind === "grouped" ? <Layers /> : <Folder />;
}

/** The name beside `smartFoldIcon`: a group's in words, as the mark holds its tag's emoji. */
export function SmartFoldName({ node }: { node: SmartFolderRowNode | SmartGroupRowNode }) {
	if (node.type === "folder") {
		return node.name;
	}
	return node.nameParts.map((part, i) => (
		// biome-ignore lint/suspicious/noArrayIndexKey: the name is rebuilt whole
		<React.Fragment key={i}>
			{"tag" in part ? (
				<TagWords name={part.tag} section="smartNames" label={part.label} />
			) : (
				part.text
			)}
		</React.Fragment>
	));
}

type SmartDrops = ReturnType<typeof useSmartDrops>;

/** What a folder's row answers a drag with; none on a group, which nothing can be put in. */
export interface FoldRowDrag {
	carried: boolean;
	aim: ReturnType<SmartDrops["aimAt"]>;
	drop: ReturnType<SmartDrops["dropOn"]>;
	rest: ReturnType<SmartDrops["restOn"]>;
	pickUp: (row: HTMLElement) => HTMLElement;
}

interface FoldRowProps {
	node: SmartFolderRowNode | SmartGroupRowNode;
	depth: number;
	drag: FoldRowDrag;
	children?: ReactNode;
}

/**
 * The row of a folder of smart playlists, or of a group in one: a press opens or closes it, on
 * Perform showing its songs too. `editing` stands in for the name while it is renamed.
 */
function FoldRow({
	node,
	depth,
	drag,
	editing,
	movable,
}: FoldRowProps & { editing?: ReactNode; movable: boolean }) {
	const performed = usePerformedList();
	const key = smartFoldKey(node);
	const open = useOpenSmartFolds().has(key);
	const toggle = () => setSmartFoldOpen(key, !open);
	const pad = childPad(depth);
	const look = { className: cn(rowBase, "text-left outline-none"), style: { paddingLeft: pad } };
	const inner = (
		<>
			<span className="shrink-0 [&_svg]:size-4 [&_svg]:opacity-70">{smartFoldIcon(node)}</span>
			<span className="min-w-0 truncate">
				<SmartFoldName node={node} />
			</span>
			{node.type === "folder" && <ScopeMark scope={node.scope} held={false} />}
		</>
	);
	const row = listRow(performed, key, null, false);
	return (
		<DropRow
			className={cn("relative", rowClass(row.current))}
			carried={drag.carried}
			item={movable ? { type: "smart", key, label: node.name } : undefined}
			pickUp={drag.pickUp}
			aimItem={drag.aim}
			dropItem={drag.drop}
			rest={drag.rest}
			tour={node.type === "group" ? "smart-group" : undefined}
		>
			{editing ??
				(row.link === null ? (
					<button type="button" aria-expanded={open} onClick={toggle} {...look}>
						{inner}
					</button>
				) : (
					<Link
						{...row.link}
						{...pageRow(node.name)}
						aria-expanded={open}
						// The link opens on the press (`usePressNavigation`), which leaves it no click of its own.
						onClickCapture={toggle}
						draggable={false}
						{...look}
					>
						{inner}
					</Link>
				))}
			<FoldButton label={node.name} open={open} pad={pad} onToggle={toggle} />
		</DropRow>
	);
}

/** The row of a group inside a "Group by" folder: there is nothing to do to it but open it. */
export const SmartGroupRow = (props: Omit<FoldRowProps, "children">) => (
	<FoldRow {...props} movable={false} />
);

/** The row of a folder someone made, with what can be done to it. */
export function SmartFolderRow({
	node,
	depth,
	drag,
	scopeEntry,
	onError,
}: FoldRowProps & {
	node: SmartFolderRowNode;
	/** Shares it or makes it private. */
	scopeEntry: MenuEntry;
	/** Why the last thing done to a folder did not work; `null` once something does. */
	onError: (error: unknown) => void;
}) {
	const [row, setRow] = useState<HTMLDivElement | null>(null);
	const [renaming, setRenaming] = useState(false);
	const [grouping, setGrouping] = useState(false);
	const rename = useRenameSmartFolder();
	const setGroupBy = useSetSmartFolderGroupBy();
	const remove = useDeleteSmartFolder();
	const say = { onError, onSuccess: () => onError(null) };
	const { kind } = node;
	const entries = smartFolderEntries(node, {
		rename: () => setRenaming(true),
		groupBy: () => setGrouping(true),
		scope: scopeEntry,
		remove: () => remove.mutate(node.id, say),
	});
	return (
		<div ref={setRow}>
			<RowMenu label={node.name} items={entries}>
				<FoldRow
					node={node}
					depth={depth}
					drag={drag}
					movable={!renaming}
					editing={
						renaming ? (
							<div
								className="flex min-w-0 flex-1 items-center gap-2 py-0.5"
								style={{ paddingLeft: childPad(depth) }}
							>
								<span className="shrink-0 text-muted-foreground [&_svg]:size-4">
									{smartFoldIcon(node)}
								</span>
								<InlineInput
									initial={node.name}
									label={`Rename ${node.name}`}
									parse={parseFolderName}
									onCancel={() => setRenaming(false)}
									onCommit={(name) => {
										setRenaming(false);
										rename.mutate({ id: node.id, name }, say);
									}}
								/>
							</div>
						) : undefined
					}
				/>
			</RowMenu>
			{kind.kind === "grouped" && (
				<Popover open={grouping} onOpenChange={setGrouping}>
					<GrowPopup anchor={row} align="start" overlap={28} title="Group by" className="w-96 p-3">
						<GroupByForm
							folder={{ name: node.name, by: kind.by }}
							onSave={({ by }) => setGroupBy.mutateAsync({ id: node.id, by })}
							onDone={() => setGrouping(false)}
						/>
					</GrowPopup>
				</Popover>
			)}
		</div>
	);
}

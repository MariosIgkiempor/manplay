import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
	CircleDot,
	FileOutput,
	ListChecks,
	Paintbrush,
	PencilLine,
	Play,
	SmilePlus,
	Trash2,
} from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import type { MenuEntry } from "#/components/menu.tsx";
import { useRowMatch } from "#/components/sidebar-row.ts";
import { useLeavePage } from "#/context/phone-nav.ts";
import { usePlayer } from "#/context/player-context.ts";
import { useSayFailed } from "#/context/undo-context.ts";
import { useActionState } from "#/lib/action-state.ts";
import {
	createTag,
	listTags,
	migrateLibraryTags,
	type Scope,
	setTagOneOf,
	type Tag,
} from "#/lib/api.ts";
import { exportNameMenuLabel } from "#/lib/export-name.ts";
import { askPageEdit, type PageEdit } from "#/lib/page-edit.ts";
import { startPainting } from "#/lib/paint-mode.ts";
import { refreshAfterTagMove, useTagMove, useTracks } from "#/lib/queries.ts";
import { TAG_SEP, type TagNode, tagWithin, trackHasTag } from "#/lib/tag-tree.ts";
import { useItemSharing } from "#/lib/use-item-sharing.tsx";
import { useLibraryTags } from "#/lib/use-library-tags.ts";

/** A rename or delete waiting for a yes: `to` is the new full name, `null` deletes. */
type Ask = { from: string; to: string | null; count: number };

/** Merging a local tag into a shared one shows its songs to everyone. */
function sharesPrivate(tags: readonly Tag[], from: string, to: string): boolean {
	const find = (name: string) => tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
	return find(from)?.scope === "local" && (find(to)?.scope ?? "shared") === "shared";
}

/** What a rename or delete tells the user before it runs. */
function askBody(ask: Ask, tags: readonly Tag[]): string {
	if (ask.to === null) {
		return `${ask.count} ${ask.count === 1 ? "song loses" : "songs lose"} it, subtags too. The songs stay in your library.`;
	}
	const note = sharesPrivate(tags, ask.from, ask.to)
		? ` “${ask.from}” is only on this device: its ${ask.count} ${ask.count === 1 ? "song becomes" : "songs become"} visible to everyone in the library.`
		: "";
	return `“${ask.to}” already exists, so its songs and these become one tag.${note}`;
}

/** Rename, merge and delete library tags, following the open tag page along. */
function useFollowingTagMove() {
	const navigate = useNavigate();
	const matchRoute = useRowMatch();
	const leavePage = useLeavePage();
	const move = useTagMove();
	/** Moves the open tag's page with it, before the lists are read again (`useTagMove`). */
	const follow = (from: string, to: string | null) => () => {
		const open = matchRoute({ to: "/tags/$", fuzzy: true });
		const current = open ? (open._splat ?? "") : null;
		if (current === null || !tagWithin(current, from)) {
			return Promise.resolve();
		}
		return to === null
			? leavePage(() => navigate({ to: "/" }))
			: navigate({
					to: "/tags/$",
					params: { _splat: to + current.slice(from.length) },
					replace: true,
				});
	};
	return {
		...move,
		follow,
		mutate: ({ from, to }: { from: string; to: string | null }) =>
			move.mutate({ from, to, follow: follow(from, to) }),
	};
}

/** "Icon…" and "Export as…" for a tag with a row of its own; each opens its page to edit it. */
function labelEntries(
	tag: Pick<Tag, "icon" | "exportName"> | undefined,
	edit: (what: PageEdit) => void,
): MenuEntry[] {
	if (tag === undefined) {
		return [];
	}
	return [
		{
			label: tag.icon === null ? "Icon…" : "Change icon…",
			icon: <SmilePlus />,
			onSelect: () => edit("icon"),
		},
		{
			label: exportNameMenuLabel(tag.exportName),
			icon: <FileOutput />,
			onSelect: () => edit("export-name"),
		},
	];
}

/**
 * "One subtag per song" for a tag with subtags: a song then takes one of them at a time, so adding
 * one takes the others off. Pressed again, songs may have several. A level that is only there for
 * its subtags becomes a tag of its own first.
 */
function oneOfEntry(
	tag: Pick<Tag, "oneOf"> | undefined,
	node: TagNode,
	toggle: (which: TagNode, on: boolean) => void,
): MenuEntry {
	if (node.children.length === 0) {
		return null;
	}
	const on = tag?.oneOf === true;
	return {
		label: on ? "Allow several subtags per song" : "One subtag per song",
		icon: on ? <ListChecks /> : <CircleDot />,
		onSelect: () => toggle(node, !on),
	};
}

/** Makes a tag's subtags one-of or ordinary, giving a level without a row of its own one first. */
async function setOneOf(node: TagNode, on: boolean): Promise<void> {
	let id = node.id;
	if (id === null) {
		await createTag(node.name);
		const made = (await listTags()).find((t) => t.name.toLowerCase() === node.name.toLowerCase());
		id = made?.id ?? null;
	}
	if (id === null) {
		throw new Error(`Could not make “${node.name}” a tag of its own`);
	}
	await setTagOneOf(id, on);
}

/** Turns "One subtag per song" on or off for a tag; why it could not, until the next try. */
function useOneOfToggle() {
	const queryClient = useQueryClient();
	const [error, setError] = useState<unknown>(null);
	const sayFailed = useSayFailed();
	const toggle = (node: TagNode, on: boolean) => {
		setError(null);
		void setOneOf(node, on)
			.catch((failure: unknown) => {
				setError(failure);
				sayFailed("Could not change its subtags")(failure);
			})
			.finally(() => queryClient.invalidateQueries({ queryKey: ["tags"] }));
	};
	return { toggle, error };
}

/**
 * The library's tags and what can be done to each, for every list of them: the sidebar's tree,
 * the phone's Tags tab and a tag's own page there. The list names a tag its own way, so Rename
 * only asks for it. Render `dialogs` once.
 */
export function useTagMenu({
	onRename,
	paints,
}: {
	onRename: (node: TagNode) => void;
	/** Painting sweeps a pointer over song rows, which a finger uses to scroll. */
	paints: boolean;
}) {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const player = usePlayer();
	const tags = useLibraryTags();
	const tracks = useTracks();
	const sharing = useItemSharing();
	const move = useFollowingTagMove();
	const oneOf = useOneOfToggle();
	const sayFailed = useSayFailed();
	const [ask, setAsk] = useState<Ask | null>(null);
	const remove = useActionState((name: string) => migrateLibraryTags([name], null), {
		removes: true,
		onFailed: sayFailed("Could not delete the tag"),
		onDone: async (_, name) => {
			await move.follow(name, null)();
			await refreshAfterTagMove(queryClient);
		},
	});
	/** A node's own tag row, when it has one. */
	const rowOf = (n: TagNode) => (tags.data ?? []).find((t) => t.id === n.id);
	const songsWith = (name: string) => (tracks.data ?? []).filter((t) => trackHasTag(t, name));

	const entries = (n: TagNode): MenuEntry[] => [
		{
			label: "Play",
			icon: <Play />,
			disabled: n.trackCount === 0,
			onSelect: () => player.play(songsWith(n.name), 0),
		},
		paints && {
			label: "Paint songs with this tag",
			icon: <Paintbrush />,
			tour: "paint-item",
			onSelect: () => startPainting(n.name),
		},
		"separator",
		{ label: "Rename", icon: <PencilLine />, onSelect: () => onRename(n) },
		oneOfEntry(rowOf(n), n, oneOf.toggle),
		...labelEntries(rowOf(n), (what) => {
			if (n.id !== null) {
				askPageEdit({ kind: "tag", id: n.id }, what);
			}
			void navigate({ to: "/tags/$", params: { _splat: n.name } });
		}),
		"separator",
		...(n.id === null
			? []
			: sharing.entries({ kind: "tag", id: n.id, name: n.name, scope: n.scope })),
		"separator",
		{
			label: "Delete…",
			icon: <Trash2 />,
			destructive: true,
			onSelect: () => setAsk({ from: n.name, to: null, count: n.trackCount }),
		},
	];

	return {
		tags,
		entries,
		songsWith,
		/** Creates an empty tag (inside `parent` when given) and opens it. */
		create: async (leaf: string, scope: Scope | undefined, parent?: string) => {
			const name = parent ? `${parent}${TAG_SEP}${leaf}` : leaf;
			await createTag(name, scope);
			await queryClient.invalidateQueries({ queryKey: ["tags"] });
			await navigate({ to: "/tags/$", params: { _splat: name } });
		},
		/** Renames a tag, asking first when that merges it into another. */
		rename: (n: TagNode, leaf: string) => {
			const cut = n.name.lastIndexOf(TAG_SEP);
			const to = cut < 0 ? leaf : `${n.name.slice(0, cut + 1)}${leaf}`;
			const taken = (tags.data ?? []).some(
				(t) =>
					t.name.toLowerCase() === to.toLowerCase() &&
					t.name.toLowerCase() !== n.name.toLowerCase(),
			);
			if (taken) {
				setAsk({ from: n.name, to, count: n.trackCount });
			} else if (to !== n.name) {
				move.mutate({ from: n.name, to });
			}
		},
		/** A move that waits, for a tag dropped on another. */
		moveTo: (from: string, to: string) =>
			move.mutateAsync({ from, to, follow: move.follow(from, to) }),
		askMerge: (from: string, to: string, count: number) => setAsk({ from, to, count }),
		unhide: sharing.unhide,
		error: move.error ?? oneOf.error ?? remove.error ?? sharing.error,
		dialogs: (
			<>
				{sharing.dialogs}
				{ask && (
					<ConfirmDialog
						title={
							ask.to === null
								? `Delete tag “${ask.from}”?`
								: `Merge “${ask.from}” into “${ask.to}”?`
						}
						confirmLabel={ask.to === null ? "Delete tag" : "Merge"}
						destructive={ask.to === null}
						busy={move.isPending || remove.pending}
						// Asked from a row's menu or as a rename commits, never by a button of its own: a
						// right-click that landed on the row's + or chevron must not turn that into the question.
						morph={false}
						onCancel={() => setAsk(null)}
						onConfirm={() => {
							if (ask.to === null) {
								void remove.start(ask.from);
							} else {
								move.mutate({ from: ask.from, to: ask.to });
							}
							setAsk(null);
						}}
					>
						{askBody(ask, tags.data ?? [])}
					</ConfirmDialog>
				)}
			</>
		),
	};
}

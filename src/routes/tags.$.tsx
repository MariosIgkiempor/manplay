import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Tag } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import type { Shareable } from "#/components/item-sharing.tsx";
import { useJellyfinMenu } from "#/components/jellyfin-menu.tsx";
import { HeaderSongSort, useChooseSongsEntry, useSongSort } from "#/components/library-songs.tsx";
import { Loaded, SongsPlaceholder } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { CollectionHeader } from "#/components/page-header.tsx";
import { usePhoneTagHeader } from "#/components/phone/phone-tag-header.tsx";
import { Screen } from "#/components/screen.tsx";
import { usePageSharing } from "#/components/sharing-control.tsx";
import { SubtagsSwitch } from "#/components/subtags-toggle.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { TagIconPicker } from "#/components/tag-icon-picker.tsx";
import { TagSongList } from "#/components/tag-song-list.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useLeavePage } from "#/context/phone-nav.ts";
import type { Tag as TagItem } from "#/lib/api.ts";
import { exportNameOf } from "#/lib/export-name.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useSetExportName, useTagMove, useTagSongs } from "#/lib/queries.ts";
import { useTagPageReach } from "#/lib/tag-page-reach.ts";
import { TAG_SEP, type TagReach, tagLeaf, tagWithin } from "#/lib/tag-tree.ts";
import { useAddSongs } from "#/lib/use-add-songs.ts";
import { useLibraryTags } from "#/lib/use-library-tags.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

export const Route = createFileRoute("/tags/$")({ component: TagPage });

const songs = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;

type Ask = { kind: "delete" } | { kind: "merge"; to: string };

/** The tag's row as the Shared / Private switch needs it; null while it has none. */
function shareableTag(tags: readonly TagItem[], name: string): Shareable | null {
	const own = tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
	return own ? { kind: "tag", id: own.id, name: own.name, scope: own.scope ?? "shared" } : null;
}

/** The tag's own row, if it has one yet, and its export name for the header. */
function useOwnTag(tags: readonly TagItem[] | undefined, listedAs: string, name: string) {
	const tag = (tags ?? []).find((t) => t.name.toLowerCase() === listedAs.toLowerCase());
	const save = useSetExportName("tag", tag?.id ?? null);
	const phone = usePhoneLayout();
	return {
		tag: tag ?? null,
		exportName: exportNameOf("tag", tag, name.replaceAll(TAG_SEP, " › "), save.mutate),
		errorLine:
			save.isError && !phone ? (
				<ErrorLine className={cn(PAGE_SIDES, "py-3")}>{String(save.error)}</ErrorLine>
			) : null,
	};
}

/** Links to the tag's subtags, and whether their songs are listed too; nothing without any. */
function SubtagRow({
	subtags,
	reach,
	onReach,
}: {
	subtags: readonly TagItem[];
	reach: TagReach;
	onReach: (reach: TagReach) => void;
}) {
	if (subtags.length === 0) {
		return null;
	}
	return (
		<div className="flex flex-wrap items-center gap-1.5">
			<span className="text-muted-foreground text-xs">Subtags</span>
			{subtags.map((c) => (
				<Link
					key={c.id}
					to="/tags/$"
					params={{ _splat: c.name }}
					className="rounded-full bg-muted px-2.5 py-1 text-xs hover:bg-muted/70"
				>
					<TagName name={c.name} section="tagPages" />{" "}
					<span className="text-muted-foreground">{c.trackCount}</span>
				</Link>
			))}
			<span className="ml-auto pl-2">
				<SubtagsSwitch reach={reach} onChange={onReach} />
			</span>
		</div>
	);
}

/** The tags this one is under, each a link to its page. */
function Parents({ names }: { names: readonly string[] }) {
	return names.map((p, i) => (
		<span key={p} className="inline-flex items-center gap-1.5">
			{i > 0 && <ChevronRight className="size-3.5" />}
			<Link to="/tags/$" params={{ _splat: p }} className="hover:text-foreground hover:underline">
				<TagName name={p} section="tagPages" />
			</Link>
		</span>
	));
}

/** What the page says when it lists no songs. */
function NoTagSongs({
	leftOutSubtags,
	onIncludeSubtags,
}: {
	leftOutSubtags: boolean;
	onIncludeSubtags: () => void;
}) {
	const addSongs = useAddSongs();
	return leftOutSubtags ? (
		<EmptyState
			kind="search"
			title="No songs have just this tag"
			action={
				<Button variant="outline" onClick={onIncludeSubtags}>
					Include subtags
				</Button>
			}
		/>
	) : (
		<EmptyState
			icon={<Tag />}
			title="No songs have this tag"
			action={<Button onClick={addSongs}>Add songs</Button>}
		/>
	);
}

const songsWhenRead = (read: { isPending: boolean; data: readonly unknown[] }) =>
	read.isPending ? undefined : read.data;

/** One library tag: its songs, and the means to rename or delete it. Subtags follow along. */
function TagPage() {
	const { _splat } = Route.useParams();
	const name = _splat ?? "";
	const navigate = useNavigate();
	const leavePage = useLeavePage();
	const [reach, setReach] = useTagPageReach(name);
	const tracks = useTagSongs(name, reach);
	// A delete or merge takes the subtags along, whatever the list shows.
	const withSubtags = useTagSongs(name);
	const tags = useLibraryTags();
	const [ask, setAsk] = useState<Ask | null>(null);

	const tagged = tracks.data;
	// Until the lists are read again after a rename, the tag and its subtags go by the old name.
	const listedAs = tracks.listedAs;
	const tagRow = shareableTag(tags.data ?? [], listedAs);
	const own = useOwnTag(tags.data, listedAs, name);
	const jellyfinMenu = useJellyfinMenu(name ? { kind: "tag", name } : null);
	const depth = name.split(TAG_SEP).length;
	const subtags = (tags.data ?? [])
		.filter((t) => tagWithin(t.name, listedAs) && t.name.split(TAG_SEP).length === depth + 1)
		.map((t) => ({ ...t, name: name + t.name.slice(listedAs.length) }));
	const parents = name
		.split(TAG_SEP)
		.slice(0, -1)
		.map((_, i, parts) => parts.slice(0, i + 1).join(TAG_SEP));
	const parentPath = parents.at(-1);

	const migrate = useTagMove();
	const phone = usePhoneLayout();

	const rename = (leaf: string) => {
		const to = parentPath ? `${parentPath}${TAG_SEP}${leaf}` : leaf;
		if (to === name) {
			return;
		}
		const taken = (tags.data ?? []).some(
			(t) =>
				t.name.toLowerCase() === to.toLowerCase() && t.name.toLowerCase() !== name.toLowerCase(),
		);
		if (taken) {
			setAsk({ kind: "merge", to });
			return;
		}
		void move(to);
	};
	const move = async (to: string) => {
		setAsk(null);
		try {
			await migrate.mutateAsync({
				from: name,
				to,
				follow: () => navigate({ to: "/tags/$", params: { _splat: to }, replace: true }),
			});
		} catch {
			// The error line under the header reports it.
		}
	};
	const destroy = async () => {
		setAsk(null);
		try {
			await migrate.mutateAsync({
				from: name,
				to: null,
				follow: () =>
					leavePage(() =>
						parentPath
							? navigate({ to: "/tags/$", params: { _splat: parentPath } })
							: navigate({ to: "/" }),
					),
			});
		} catch {
			// The error line under the header reports it.
		}
	};

	const sort = useSongSort(tagged);
	const sharing = usePageSharing(tagRow);
	const chooseSongs = useChooseSongsEntry(tagged.length);
	const count = !tracks.isPending && !tracks.isError && <span>{songs(tagged.length)}</span>;
	const onPhone = usePhoneTagHeader({
		name: listedAs,
		tag: own.tag,
		parent: parentPath,
		hasSubtags: subtags.length > 0,
		reach,
		onReach: setReach,
	});
	const desktopHeader = {
		kind: parents.length > 0 && <Parents names={parents} />,
		meta: count,
		titleIcon: <TagIconPicker tag={own.tag} />,
		menuExtra: jellyfinMenu,
		children: <SubtagRow subtags={subtags} reach={reach} onReach={setReach} />,
	};
	const phoneHeader = {
		meta: (
			<>
				{onPhone.parent}
				{count}
				{sharing.mark}
			</>
		),
		titleIcon: onPhone.icon,
		choose: chooseSongs,
		phoneMenu: [...jellyfinMenu, ...onPhone.entries],
		children: onPhone.subtags,
	};
	return (
		<Screen
			header={
				<CollectionHeader
					what="tag"
					sort={<HeaderSongSort songs={songsWhenRead(tracks)} sort={sort} />}
					{...(phone ? phoneHeader : desktopHeader)}
					title={tagLeaf(name)}
					tracks={sort.sorted}
					onRename={rename}
					onDelete={() => setAsk({ kind: "delete" })}
					badge={sharing.control}
					exportName={own.exportName}
				/>
			}
		>
			<div>
				{migrate.isError && !phone && (
					<ErrorLine className={cn(PAGE_SIDES, "py-3")}>{String(migrate.error)}</ErrorLine>
				)}
				{own.errorLine}
				<Loaded queries={[tracks]} what="this tag's songs" placeholder={<SongsPlaceholder />}>
					{() => (
						<TagSongList
							name={name}
							reach={reach}
							songs={sort.sorted}
							empty={
								<NoTagSongs
									leftOutSubtags={reach === "tagOnly" && subtags.length > 0}
									onIncludeSubtags={() => setReach("withSubtags")}
								/>
							}
						/>
					)}
				</Loaded>
			</div>
			{phone && onPhone.sheets}
			{ask?.kind === "delete" && (
				<ConfirmDialog
					title={`Delete tag “${name}”?`}
					confirmLabel="Delete tag"
					destructive
					onCancel={() => setAsk(null)}
					onConfirm={() => void destroy()}
				>
					Taken off {songs(withSubtags.data.length)}
					{subtags.length > 0 && ", and its subtags are deleted"}. The songs stay in your library.
				</ConfirmDialog>
			)}
			{ask?.kind === "merge" && (
				<ConfirmDialog
					title={`Merge into “${ask.to}”?`}
					confirmLabel="Merge"
					// Asked as a rename commits, which can be a press on any button that took the focus.
					morph={false}
					onCancel={() => setAsk(null)}
					onConfirm={() => void move(ask.to)}
				>
					“{ask.to}” already exists. {songs(withSubtags.data.length)} move to it and this tag goes.
				</ConfirmDialog>
			)}
		</Screen>
	);
}

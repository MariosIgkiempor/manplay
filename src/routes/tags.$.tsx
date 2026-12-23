import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Tag } from "lucide-react";
import { type ReactElement, useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import type { Shareable } from "#/components/item-sharing.tsx";
import { useJellyfinMenu } from "#/components/jellyfin-menu.tsx";
import { SongsBar, useChooseSongsEntry, useListedSongs } from "#/components/library-songs.tsx";
import { Loaded, SongsPlaceholder } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { CollectionHeader, FiguresPending } from "#/components/page-header.tsx";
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
import { TAG_SEP, tagLeaf, tagWithin } from "#/lib/tag-tree.ts";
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

/** The tags `name` is under, and those one level below it, which the lists still have by `listedAs`. */
function tagsAround(name: string, listedAs: string, tags: readonly TagItem[] = []) {
	const depth = name.split(TAG_SEP).length;
	return {
		parents: name
			.split(TAG_SEP)
			.slice(0, -1)
			.map((_, i, parts) => parts.slice(0, i + 1).join(TAG_SEP)),
		subtags: tags
			.filter((t) => tagWithin(t.name, listedAs) && t.name.split(TAG_SEP).length === depth + 1)
			.map((t) => ({ ...t, name: name + t.name.slice(listedAs.length) })),
	};
}

/** Links to the tag's subtags, over its songs. */
function SubtagRow({ subtags }: { subtags: readonly TagItem[] }) {
	return (
		<nav
			aria-label="Subtags"
			className={cn(
				PAGE_SIDES,
				"flex flex-wrap items-center gap-1.5 border-hairline border-b py-2.5",
			)}
		>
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
		</nav>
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

/** How many songs the page lists. */
function TagFigure({ tracks, shown }: { tracks: ReturnType<typeof useTagSongs>; shown: number }) {
	return tracks.isPending ? <FiguresPending /> : !tracks.isError && <span>{songs(shown)}</span>;
}

/** What the page says when it lists no songs. */
function NoTagSongs({
	noMatch,
	leftOutSubtags,
	onIncludeSubtags,
}: {
	/** What a search that found nothing says. */
	noMatch: ReactElement | false;
	leftOutSubtags: boolean;
	onIncludeSubtags: () => void;
}) {
	const addSongs = useAddSongs();
	if (noMatch) {
		return noMatch;
	}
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

/** Renames, merges and deletes the tag `name`, the last two after a question (`ask`). */
function useTagEdits(
	name: string,
	tags: readonly TagItem[] | undefined,
	parentPath: string | undefined,
) {
	const navigate = useNavigate();
	const leavePage = useLeavePage();
	const migrate = useTagMove();
	const phone = usePhoneLayout();
	const [ask, setAsk] = useState<Ask | null>(null);

	const rename = (leaf: string) => {
		const to = parentPath ? `${parentPath}${TAG_SEP}${leaf}` : leaf;
		if (to === name) {
			return;
		}
		const taken = (tags ?? []).some(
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
	const errorLine = migrate.isError && !phone && (
		<ErrorLine className={cn(PAGE_SIDES, "py-3")}>{String(migrate.error)}</ErrorLine>
	);
	return { ask, setAsk, rename, move, destroy, errorLine };
}

/** The question before a tag is deleted, or merged into one that has the name it was given. */
function TagQuestion({
	ask,
	name,
	held,
	hasSubtags,
	onCancel,
	onDelete,
	onMerge,
}: {
	ask: Ask | null;
	name: string;
	/** Songs with the tag or a subtag of it. */
	held: number;
	hasSubtags: boolean;
	onCancel: () => void;
	onDelete: () => void;
	onMerge: (to: string) => void;
}) {
	return (
		<>
			{ask?.kind === "delete" && (
				<ConfirmDialog
					title={`Delete tag “${name}”?`}
					confirmLabel="Delete tag"
					destructive
					onCancel={onCancel}
					onConfirm={onDelete}
				>
					Taken off {songs(held)}
					{hasSubtags && ", and its subtags are deleted"}. The songs stay in your library.
				</ConfirmDialog>
			)}
			{ask?.kind === "merge" && (
				<ConfirmDialog
					title={`Merge into “${ask.to}”?`}
					confirmLabel="Merge"
					// Asked as a rename commits, which can be a press on any button that took the focus.
					morph={false}
					onCancel={onCancel}
					onConfirm={() => onMerge(ask.to)}
				>
					“{ask.to}” already exists. {songs(held)} move to it and this tag goes.
				</ConfirmDialog>
			)}
		</>
	);
}

/** One library tag: its songs, and the means to rename or delete it. Subtags follow along. */
function TagPage() {
	const { _splat } = Route.useParams();
	const name = _splat ?? "";
	const [reach, setReach] = useTagPageReach(name);
	const tracks = useTagSongs(name, reach);
	// A delete or merge takes the subtags along, whatever the list shows.
	const withSubtags = useTagSongs(name);
	const tags = useLibraryTags();

	const tagged = tracks.data;
	// Until the lists are read again after a rename, the tag and its subtags go by the old name.
	const listedAs = tracks.listedAs;
	const tagRow = shareableTag(tags.data ?? [], listedAs);
	const own = useOwnTag(tags.data, listedAs, name);
	const jellyfinMenu = useJellyfinMenu(name ? { kind: "tag", name } : null);
	const { parents, subtags } = tagsAround(name, listedAs, tags.data);
	const hasSubtags = subtags.length > 0;
	const parentPath = parents.at(-1);

	const { ask, setAsk, rename, move, destroy, errorLine } = useTagEdits(
		name,
		tags.data,
		parentPath,
	);
	const phone = usePhoneLayout();

	const listed = useListedSongs({
		of: `tag:${name}`,
		songs: tracks.isPending ? undefined : tagged,
		expected: own.tag?.trackCount,
	});
	const sharing = usePageSharing(tagRow);
	const chooseSongs = useChooseSongsEntry(tagged.length);
	const count = <TagFigure tracks={tracks} shown={listed.shown.length} />;
	const onPhone = usePhoneTagHeader({
		name: listedAs,
		tag: own.tag,
		parent: parentPath,
	});
	const desktopHeader = {
		kind: parents.length > 0 && <Parents names={parents} />,
		meta: !tracks.isError && (
			<>
				{count}
				{sharing.mark}
			</>
		),
		titleIcon: <TagIconPicker tag={own.tag} />,
		menuExtra: [sharing.entry, ...jellyfinMenu],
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
	};
	return (
		<Screen
			header={
				<CollectionHeader
					what="tag"
					{...(phone ? phoneHeader : desktopHeader)}
					title={tagLeaf(name)}
					tracks={listed.shown}
					onRename={rename}
					onDelete={() => setAsk({ kind: "delete" })}
					exportName={own.exportName}
				/>
			}
		>
			<div>
				{phone
					? onPhone.subtags && <div className="px-4 pt-3 pb-1">{onPhone.subtags}</div>
					: hasSubtags && <SubtagRow subtags={subtags} />}
				<SongsBar list={listed}>
					{hasSubtags && <SubtagsSwitch reach={reach} onChange={setReach} />}
				</SongsBar>
				{errorLine}
				{own.errorLine}
				<Loaded queries={[tracks]} what="this tag's songs" placeholder={<SongsPlaceholder />}>
					{() => (
						<TagSongList
							name={name}
							reach={reach}
							songs={listed.shown}
							empty={
								<NoTagSongs
									noMatch={listed.noMatch}
									leftOutSubtags={reach === "tagOnly" && hasSubtags}
									onIncludeSubtags={() => setReach("withSubtags")}
								/>
							}
						/>
					)}
				</Loaded>
			</div>
			{phone ? onPhone.sheets : sharing.dialogs}
			<TagQuestion
				ask={ask}
				name={name}
				held={withSubtags.data.length}
				hasSubtags={hasSubtags}
				onCancel={() => setAsk(null)}
				onDelete={() => void destroy()}
				onMerge={(to) => void move(to)}
			/>
		</Screen>
	);
}

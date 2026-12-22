import { Popover, PopoverTrigger } from "@ui-sdk/react/popover";
import { Plus, Tag as TagIcon, Trash2 } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useState } from "react";
import { Caps, KeyRecorder } from "#/components/key-recorder.tsx";
import { Group } from "#/components/screen.tsx";
import { TagMark, TagWords } from "#/components/tag-icon.tsx";
import { noTagsText, TagTree } from "#/components/tag-tree.tsx";
import { Button } from "#/components/ui/button.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import type { Tag } from "#/lib/api.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { useOptionCursor } from "#/lib/option-cursor.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import {
	type Chord,
	chordLabel,
	chordParts,
	clashText,
	shortcutDef,
	unbind,
} from "#/lib/shortcuts.ts";
import {
	clearTagKey,
	reservedForTagKey,
	setTagKey,
	shortcutsOnKey,
	tagOnKey,
} from "#/lib/tag-keys.ts";
import { bestMatch, type TagLevel, tagRows } from "#/lib/tag-options.ts";
import { yourTagId } from "#/lib/tutorial-script.ts";
import { useLibraryTags } from "#/lib/use-library-tags.ts";
import { getOverrides, setOverrides, useBindings, useMacLabels } from "#/lib/use-shortcuts.ts";
import { getTagKeys, setTagKeys, useTagKeys } from "#/lib/use-tag-keys.ts";
import { cn } from "#/lib/utils.ts";

/** The library's tags, in the sidebar's order. */
export function useTagList(): readonly Tag[] {
	return useLibraryTags().data ?? [];
}

/**
 * Records a key for one tag. A key some app or list shortcut has, or another tag, clashes; "Use
 * anyway" takes it from them.
 */
export function TagKeyRecorder({ tag, onClose }: { tag: Tag; onClose: () => void }) {
	const bindings = useBindings();
	const keys = useTagKeys();
	const tags = useTagList();
	const replacing = keys.get(tag.id) ?? null;
	const otherTag = (chord: Chord) => {
		const id = tagOnKey(keys, chord);
		return id === null || id === tag.id ? null : (tags.find((t) => t.id === id) ?? null);
	};
	const clash = (chord: Chord) => {
		const other = otherTag(chord);
		return clashText(reservedForTagKey(chord), [
			...shortcutsOnKey(bindings, chord).map((id) => `“${shortcutDef(id).label}”`),
			...(other ? [`the key of the tag “${other.name}”`] : []),
		]);
	};
	const save = (chord: Chord) => {
		let overrides = getOverrides();
		for (const id of shortcutsOnKey(bindings, chord)) {
			overrides = unbind(overrides, id, chord);
		}
		if (overrides !== getOverrides()) {
			setOverrides(overrides);
		}
		setTagKeys(setTagKey(getTagKeys(), tag.id, chord));
	};
	return (
		<KeyRecorder
			replacing={replacing}
			clash={clash}
			save={save}
			onClose={onClose}
			actions={
				replacing && (
					<Button
						size="xs"
						variant="ghost"
						className="hover:text-destructive"
						onClick={() => {
							setTagKeys(clearTagKey(getTagKeys(), tag.id));
							onClose();
						}}
					>
						<Trash2 /> Remove
					</Button>
				)
			}
		/>
	);
}

/** Finds a tag by name to give it a key; the field keeps focus while the arrows move. */
function TagFinder({ onPick, onClose }: { onPick: (tag: Tag) => void; onClose: () => void }) {
	const tags = useTagList();
	const keys = useTagKeys();
	const mac = useMacLabels();
	const yours = yourTagId(tags);
	const [query, setQuery] = useState("");
	const options = tagRows(tags, query, (node) => node.id !== null);
	const cursor = useOptionCursor({
		options,
		start: bestMatch(options, query),
		onPick: ({ node }) => {
			const tag = tags.find((t) => t.id === node.id);
			if (tag) {
				onPick(tag);
			}
		},
	});
	const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
		if (cursor.takeKey(e) || e.key !== "Escape") {
			return;
		}
		// Escape empties the field first, then closes, as every search field does.
		e.preventDefault();
		e.stopPropagation();
		if (query === "") {
			onClose();
		} else {
			setQuery("");
		}
	};
	const chordOf = ({ node }: TagLevel) => {
		const chord = node.id === null ? undefined : keys.get(node.id);
		return chord && <Caps caps={chordParts(chord, mac)} />;
	};
	return (
		<div>
			<input
				{...cursor.fieldProps(true)}
				// biome-ignore lint/a11y/noAutofocus: the card opens to find a tag, so typing starts at once
				autoFocus
				value={query}
				onChange={(e) => {
					setQuery(e.target.value);
					cursor.restart();
				}}
				onKeyDown={onKeyDown}
				enterKeyHint="search"
				placeholder="Find a tag…"
				aria-label="Find a tag to give a key"
				className="mb-1 h-8 w-full rounded-md border bg-background px-2 text-sm outline-none focus-visible:border-ring"
			/>
			<TagTree
				cursor={cursor}
				trailing={chordOf}
				tour={({ id }) => (id === yours ? "tag-key-option" : undefined)}
			>
				{noTagsText(query)}
			</TagTree>
		</div>
	);
}

/**
 * The card a "give a tag a key" button grows into: find the tag, then press its key. `tag` skips
 * straight to the key.
 */
export function TagKeyCard({
	open,
	onOpenChange,
	trigger,
	tag: given,
	align = "end",
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	trigger: ReactNode;
	tag?: Tag;
	align?: "start" | "end";
}) {
	const [picked, setPicked] = useState<Tag | null>(null);
	const tag = given ?? picked;
	const close = () => {
		onOpenChange(false);
		setPicked(null);
	};
	return (
		<Popover
			open={open}
			onOpenChange={(next) => {
				onOpenChange(next);
				if (!next) {
					setPicked(null);
				}
			}}
		>
			{trigger}
			<GrowPopup
				overlap={32}
				align={align}
				title={tag ? `Key for ${tag.name}` : "Give a tag a key"}
				className="w-80 p-3"
			>
				{open &&
					(tag ? (
						<TagKeyRecorder tag={tag} onClose={close} />
					) : (
						<TagFinder onPick={setPicked} onClose={close} />
					))}
			</GrowPopup>
		</Popover>
	);
}

/** One tag with its key, pressed to change or take it off. */
function TagKeyRow({ tag, chord }: { tag: Tag; chord: Chord }) {
	const mac = useMacLabels();
	const [open, setOpen] = useState(false);
	return (
		<div className={cn(PAGE_SIDES, "flex min-h-9 items-center gap-4 py-2")}>
			<span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
				<TagMark name={tag.name} className="text-muted-foreground" />
				<TagWords name={tag.name} section="tagKeys" />
			</span>
			<TagKeyCard
				open={open}
				onOpenChange={setOpen}
				tag={tag}
				trigger={
					<PopoverTrigger
						aria-label={`Change ${chordLabel(chord, mac)} for the tag ${tag.name}`}
						className="rounded-lg p-1 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 data-[open]:bg-primary/10"
					>
						<Caps caps={chordParts(chord, mac)} />
					</PopoverTrigger>
				}
			/>
		</div>
	);
}

/**
 * Settings' list of the tags that have a key of their own, and the button to give one a key.
 */
export function TagKeySettings() {
	const tags = useTagList();
	const keys = useTagKeys();
	const [adding, setAdding] = useState(false);
	const keyed = tags.flatMap((tag) => {
		const chord = keys.get(tag.id);
		return chord ? [{ tag, chord }] : [];
	});
	return (
		<Group
			icon={<TagIcon className="size-4 text-muted-foreground" />}
			title="Tag keys"
			description="In a song list, tags the songs at the cursor. Elsewhere, the playing song."
			action={
				<TagKeyCard
					open={adding}
					onOpenChange={setAdding}
					trigger={
						<PopoverTrigger
							render={<Button type="button" size="sm" variant="ghost" />}
							aria-label="Give a tag a key"
						>
							<Plus /> Give a tag a key
						</PopoverTrigger>
					}
				/>
			}
		>
			<div {...LIST_GROUP} className="divide-y divide-hairline">
				{keyed.map(({ tag, chord }) => (
					<TagKeyRow key={tag.id} tag={tag} chord={chord} />
				))}
				{keyed.length === 0 && (
					<p className={cn(PAGE_SIDES, "py-3 text-muted-foreground text-sm")}>
						No tag has a key yet
					</p>
				)}
			</div>
		</Group>
	);
}

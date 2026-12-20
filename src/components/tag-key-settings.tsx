import { useQuery } from "@tanstack/react-query";
import { Popover, PopoverTrigger } from "@ui-sdk/react/popover";
import { Plus, Tag as TagIcon, Trash2 } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useId, useState } from "react";
import { Caps, KeyRecorder } from "#/components/key-recorder.tsx";
import { Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import { listTags, type Tag } from "#/lib/api.ts";
import { compareText, foldText } from "#/lib/compare-text.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { pickerKey } from "#/lib/playing-picker.ts";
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
import { tourTarget } from "#/lib/tutorial-script.ts";
import { getOverrides, setOverrides, useBindings, useMacLabels } from "#/lib/use-shortcuts.ts";
import { getTagKeys, setTagKeys, useTagKeys } from "#/lib/use-tag-keys.ts";
import { cn } from "#/lib/utils.ts";

/** The library's tags, by name. */
export function useTagList(): readonly Tag[] {
	return useQuery({ queryKey: ["tags"], queryFn: listTags }).data ?? [];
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
	const [query, setQuery] = useState("");
	const [active, setActive] = useState(0);
	const listId = useId();
	const needle = foldText(query.trim());
	const rows = tags
		.filter((t) => foldText(t.name).includes(needle))
		.sort((a, b) => compareText(a.name, b.name));
	const at = Math.max(0, Math.min(active, rows.length - 1));

	const pick = () => {
		const row = rows[at];
		if (row) {
			onPick(row);
		}
	};
	// Escape empties the field first, then closes, as every search field does.
	const clearOrClose = () => (query === "" ? onClose() : setQuery(""));
	const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
		const key = pickerKey(e);
		if (key === null) {
			return;
		}
		e.preventDefault();
		if (key.kind === "step") {
			setActive((at + key.by + rows.length) % Math.max(rows.length, 1));
		} else if (key.kind === "pick") {
			pick();
		} else {
			e.stopPropagation();
			clearOrClose();
		}
	};

	return (
		<div>
			<input
				// biome-ignore lint/a11y/noAutofocus: the card opens to find a tag, so typing starts at once
				autoFocus
				value={query}
				onChange={(e) => {
					setQuery(e.target.value);
					setActive(0);
				}}
				onKeyDown={onKeyDown}
				placeholder="Find a tag…"
				aria-label="Find a tag to give a key"
				role="combobox"
				aria-expanded
				aria-controls={listId}
				aria-activedescendant={rows[at] ? `${listId}-${at}` : undefined}
				spellCheck={false}
				autoComplete="off"
				className="mb-1 h-8 w-full rounded-md border bg-background px-2 text-sm outline-none focus-visible:border-ring"
			/>
			<div id={listId} role="listbox" className="max-h-64 overflow-y-auto">
				{rows.map((tag, i) => {
					const chord = keys.get(tag.id);
					return (
						// biome-ignore lint/a11y/useKeyWithClickEvents: keyboard handled by the field
						<div
							key={tag.id}
							id={`${listId}-${i}`}
							role="option"
							aria-selected={i === at}
							tabIndex={-1}
							// The field keeps focus; the pick lands on the click, as in the search's list.
							onMouseDown={(e) => e.preventDefault()}
							onClick={() => onPick(tag)}
							onMouseEnter={() => setActive(i)}
							{...tourTarget("tag-key-option")}
							className={cn(
								"flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm [&_svg]:size-4 [&_svg]:shrink-0",
								i === at && "bg-muted",
							)}
						>
							<TagIcon className="text-muted-foreground" />
							<span className="min-w-0 flex-1 truncate">{tag.name}</span>
							{chord && <Caps caps={chordParts(chord, mac)} />}
						</div>
					);
				})}
				{rows.length === 0 && (
					<div className="px-2 py-1.5 text-muted-foreground text-sm">
						{tags.length === 0 ? "No tags yet." : "No tag has that name."}
					</div>
				)}
			</div>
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
				<TagIcon className="size-4 shrink-0 text-muted-foreground" />
				<span className="truncate">{tag.name}</span>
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
 * `when` draws the section's "when" line as the other sections do.
 */
export function TagKeySettings({ when }: { when: (text: string) => ReactNode }) {
	const tags = useTagList();
	const keys = useTagKeys();
	const [adding, setAdding] = useState(false);
	const keyed = tags
		.flatMap((tag) => {
			const chord = keys.get(tag.id);
			return chord ? [{ tag, chord }] : [];
		})
		.sort((a, b) => compareText(a.tag.name, b.tag.name));
	return (
		<Group
			icon={<TagIcon className="size-4 text-muted-foreground" />}
			title="Tag keys"
			description={when("In a song list: the songs at the cursor. Elsewhere: the playing song.")}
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
						No tag has a key yet. A tag's key turns it on or off with one press.
					</p>
				)}
			</div>
		</Group>
	);
}

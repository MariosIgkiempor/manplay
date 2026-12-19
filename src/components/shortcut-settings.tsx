import { useQuery } from "@tanstack/react-query";
import { Popover, PopoverTrigger } from "@ui-sdk/react/popover";
import {
	Compass,
	Flag,
	FolderTree,
	Grid3x3,
	Headphones,
	Keyboard,
	ListMusic,
	MoveHorizontal,
	Plus,
	RotateCcw,
	Scissors,
	Trash2,
	Wrench,
} from "lucide-react";
import * as React from "react";
import { type ReactNode, useState } from "react";
import { Caps, KeyRecorder } from "#/components/key-recorder.tsx";
import { Group } from "#/components/screen.tsx";
import { TagKeySettings } from "#/components/tag-key-settings.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import { listTags } from "#/lib/api.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { keyLabel } from "#/lib/platform.ts";
import {
	assign,
	type Bindings,
	type Chord,
	chordLabel,
	chordParts,
	clashText,
	conflictsWith,
	isCustom,
	reservedFor,
	resetOne,
	SHORTCUTS,
	type ShortcutDef,
	type ShortcutId,
	type ShortcutScope,
	shortcutDef,
	unbind,
} from "#/lib/shortcuts.ts";
import { clearTagKey, tagOnKey } from "#/lib/tag-keys.ts";
import { getOverrides, setOverrides, useBindings, useMacLabels } from "#/lib/use-shortcuts.ts";
import { getTagKeys, setTagKeys, useTagKeys } from "#/lib/use-tag-keys.ts";
import { cn } from "#/lib/utils.ts";

/** The card that is open: which action, and which of its keys it replaces (null adds one). */
interface Editing {
	id: ShortcutId;
	replacing: Chord | null;
}

/** When each kind of shortcut listens; the same words under every section of that kind. */
const WHEN: Record<ShortcutScope, string> = {
	app: "Always, except while typing",
	deck: "The waveform is shown",
	files: "The file browser has focus",
	list: "A song list or a grid of albums or artists has focus (J or K from the page goes there)",
};

const ICON = "size-4 text-muted-foreground";

/** Settings' sections, in order: one per group of `SHORTCUTS`. */
const SECTIONS: readonly {
	scope: ShortcutScope;
	group: string;
	title: string;
	icon: ReactNode;
	/** When it listens, where that is narrower than its scope's. */
	when?: string;
}[] = [
	{ scope: "app", group: "Anywhere", title: "General", icon: <Keyboard className={ICON} /> },
	{
		scope: "app",
		group: "Tagging while listening",
		title: "Tagging while listening",
		icon: <Headphones className={ICON} />,
		when: "Tagging while listening, except while typing",
	},
	{ scope: "app", group: "Go to", title: "Pages", icon: <Compass className={ICON} /> },
	{
		scope: "list",
		group: "Song lists",
		title: "Lists and grids",
		icon: <ListMusic className={ICON} />,
	},
	{
		scope: "deck",
		group: "Move",
		title: "Playhead and zoom",
		icon: <MoveHorizontal className={ICON} />,
	},
	{ scope: "deck", group: "Beat grid", title: "Beat grid", icon: <Grid3x3 className={ICON} /> },
	{ scope: "deck", group: "Cues", title: "Cues", icon: <Flag className={ICON} /> },
	{
		scope: "files",
		group: "Move around",
		title: "Browsing",
		icon: <FolderTree className={ICON} />,
	},
	{ scope: "files", group: "Organize", title: "Organizing", icon: <Scissors className={ICON} /> },
	{
		scope: "files",
		group: "Fix and tag",
		title: "Fixing and tagging",
		icon: <Wrench className={ICON} />,
	},
];

/** A section's "when" line: the label, then the condition. */
function When({ children }: { children: ReactNode }) {
	return (
		<span className="flex items-center gap-2">
			<span className="rounded bg-foreground/[0.06] px-1.5 py-px font-medium text-2xs text-muted-foreground">
				When
			</span>
			<span>{children}</span>
		</span>
	);
}

/** Every keyboard shortcut, by where it works; the bindable ones can be changed here. */
export function ShortcutSettings() {
	const bindings = useBindings();
	const [editing, setEditing] = useState<Editing | null>(null);
	const customised = SHORTCUTS.some((s) => isCustom(bindings, s.id));
	const rows = { bindings, editing, onEdit: setEditing };

	return (
		<>
			<div
				className={cn(
					PAGE_SIDES,
					"flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-hairline border-b py-2.5",
				)}
			>
				<p className="max-w-prose text-muted-foreground text-sm">
					Click a shortcut to record a new one. Kept on this computer only.
				</p>
				{/* Stays once nothing is left to reset, so its question has a button to land back in. */}
				<ConfirmButton
					variant="ghost"
					size="sm"
					disabled={!customised}
					confirmLabel="Reset all shortcuts"
					consequence="Every shortcut you recorded goes back to its default."
					onConfirm={() => setOverrides({})}
				>
					<RotateCcw /> Reset all
				</ConfirmButton>
			</div>
			{SECTIONS.map((section) => (
				<React.Fragment key={section.group}>
					<Group
						icon={section.icon}
						title={section.title}
						description={<When>{section.when ?? WHEN[section.scope]}</When>}
					>
						{SHORTCUTS.filter((s) => s.scope === section.scope && s.group === section.group).map(
							(def) => (
								<ShortcutRow key={def.id} def={def} {...rows} />
							),
						)}
					</Group>
					{/* A tag's own key turns it on or off; beside the keys used while tagging. */}
					{section.group === "Tagging while listening" && (
						<TagKeySettings when={(text) => <When>{text}</When>} />
					)}
				</React.Fragment>
			))}
		</>
	);
}

function ShortcutRow({
	def,
	bindings,
	editing,
	onEdit,
}: {
	def: ShortcutDef;
	bindings: Bindings;
	editing: Editing | null;
	onEdit: (e: Editing | null) => void;
}) {
	const mac = useMacLabels();
	const keys = bindings.get(def.id) ?? [];
	const isOpen = (replacing: Chord | null) =>
		editing?.id === def.id && editing.replacing === replacing;

	return (
		<div className={cn(PAGE_SIDES, "py-2")}>
			<div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-2">
				<span className="flex min-w-0 flex-1 items-baseline gap-2 text-sm">
					{def.label}
					{def.fineWithAlt && (
						<span className="text-muted-foreground text-xs">{keyLabel("⌥ for finer steps")}</span>
					)}
				</span>
				<div {...LIST_GROUP} className="flex flex-wrap items-center justify-end gap-1">
					{keys.length === 0 && <span className="px-1 text-muted-foreground text-xs">None</span>}
					{keys.map((chord) => (
						<RecorderCard
							key={chord}
							def={def}
							replacing={chord}
							bindings={bindings}
							open={isOpen(chord)}
							onOpenChange={(open) => onEdit(open ? { id: def.id, replacing: chord } : null)}
							trigger={
								<PopoverTrigger
									aria-label={`Change ${chordLabel(chord, mac)} for ${def.label}`}
									className="rounded-lg p-1 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 data-[open]:bg-primary/10"
								>
									<Caps caps={chordParts(chord, mac)} />
								</PopoverTrigger>
							}
						/>
					))}
					<RecorderCard
						def={def}
						replacing={null}
						bindings={bindings}
						open={isOpen(null)}
						onOpenChange={(open) => onEdit(open ? { id: def.id, replacing: null } : null)}
						trigger={
							<PopoverTrigger
								aria-label={`Add a key for ${def.label}`}
								className="grid size-8 place-items-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 data-[open]:bg-primary/10 data-[open]:text-primary [&_svg]:size-3.5"
							>
								<Plus />
							</PopoverTrigger>
						}
					/>
				</div>
			</div>
		</div>
	);
}

/**
 * The card a shortcut grows into when clicked, after Raycast's hotkey recorder: the keys show as
 * big keycaps while held, a free key saves at once, and one already in use says what will lose it.
 */
function RecorderCard({
	def,
	replacing,
	bindings,
	open,
	onOpenChange,
	trigger,
}: {
	def: ShortcutDef;
	replacing: Chord | null;
	bindings: Bindings;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	trigger: ReactNode;
}) {
	return (
		<Popover open={open} onOpenChange={onOpenChange}>
			{trigger}
			{/* Grows out of the keys it changes, over the row, instead of opening beside them. */}
			<GrowPopup overlap={36} align="end" title={def.label} className="w-80 p-3">
				{open && (
					<Recorder
						def={def}
						replacing={replacing}
						bindings={bindings}
						onClose={() => onOpenChange(false)}
					/>
				)}
			</GrowPopup>
		</Popover>
	);
}

/**
 * The recorder for one action's key. A key that a tag has (see Tag keys) clashes too where both
 * would hear it, and "Use anyway" takes it from the tag.
 */
function Recorder({
	def,
	replacing,
	bindings,
	onClose,
}: {
	def: ShortcutDef;
	replacing: Chord | null;
	bindings: Bindings;
	onClose: () => void;
}) {
	const tags = useQuery({ queryKey: ["tags"], queryFn: listTags });
	const tagKeys = useTagKeys();
	const sharesWithTags = def.scope === "app" || def.scope === "list";
	const taggedOn = (chord: Chord) => {
		const id = sharesWithTags ? tagOnKey(tagKeys, chord) : null;
		return id === null ? null : ((tags.data ?? []).find((t) => t.id === id) ?? null);
	};
	const clash = (chord: Chord) => {
		const tag = taggedOn(chord);
		const others = [
			...conflictsWith(bindings, def.id, chord).map((id) => `“${shortcutDef(id).label}”`),
			...(tag ? [`the key of the tag “${tag.name}”`] : []),
		];
		return clashText(reservedFor(chord, def.id), others);
	};
	const save = (chord: Chord) => {
		const tag = taggedOn(chord);
		if (tag) {
			setTagKeys(clearTagKey(getTagKeys(), tag.id));
		}
		setOverrides(assign(getOverrides(), def.id, chord, replacing));
	};
	return (
		<KeyRecorder
			replacing={replacing}
			ignoreAlt={def.fineWithAlt === true}
			clash={clash}
			save={save}
			onClose={onClose}
			actions={
				<RecorderActions def={def} replacing={replacing} bindings={bindings} onDone={onClose} />
			}
		/>
	);
}

/** Taking the key off, or back to the action's keys out of the box. */
function RecorderActions({
	def,
	replacing,
	bindings,
	onDone,
}: {
	def: ShortcutDef;
	replacing: Chord | null;
	bindings: Bindings;
	onDone: () => void;
}) {
	return (
		<span className="flex gap-0.5">
			{isCustom(bindings, def.id) && (
				<Button
					size="xs"
					variant="ghost"
					onClick={() => {
						setOverrides(resetOne(getOverrides(), def.id));
						onDone();
					}}
				>
					<RotateCcw /> Default
				</Button>
			)}
			{replacing && (
				<Button
					size="xs"
					variant="ghost"
					className="hover:text-destructive"
					onClick={() => {
						setOverrides(unbind(getOverrides(), def.id, replacing));
						onDone();
					}}
				>
					<Trash2 /> Remove
				</Button>
			)}
		</span>
	);
}

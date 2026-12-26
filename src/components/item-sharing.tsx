import { useMutation, useQuery } from "@tanstack/react-query";
import { EyeOff, Lock, TriangleAlert, Users } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import { RowMenu } from "#/components/menu.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { CHILD_PAD, rowBase } from "#/components/sidebar-row.ts";
import { StatusIcon } from "#/components/status-icon.tsx";
import { ChoicePill, type PillSide } from "#/components/ui/choice-pill.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { RadioChoice } from "#/components/ui/radio.tsx";
import { SegmentedPill } from "#/components/view-toggle.tsx";
import {
	type ItemKind,
	type LocalTagUse,
	makePrivate,
	makeSmartFolderPrivate,
	privatePreview,
	type Scope,
	type SmartFolderId,
	shareItem,
	sharePreview,
	shareSmartFolder,
	smartFolderPrivatePreview,
	smartFolderSharePreview,
	type TagChoice,
} from "#/lib/api.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { useDefaultScope, useSharingOn } from "#/lib/queries.ts";
import { useInTagOrder } from "#/lib/use-library-tags.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

interface Shared {
	name: string;
	scope: Scope;
}

/** What a tag's, playlist's or smart playlist's menu needs to know about it. */
export interface ShareableItem extends Shared {
	kind: ItemKind;
	id: number;
}

/** A folder of smart playlists, which is shared or private as they are. */
export interface ShareableFolder extends Shared {
	kind: "smart_folder";
	id: SmartFolderId;
}

/** What can be shared with the library or kept to this device. */
export type Shareable = ShareableItem | ShareableFolder;

const KIND_WORD: Record<Shareable["kind"], string> = {
	tag: "tag",
	playlist: "playlist",
	smart_playlist: "smart playlist",
	smart_folder: "folder",
};

const previewShare = (item: Shareable) =>
	item.kind === "smart_folder"
		? smartFolderSharePreview(item.id)
		: sharePreview(item.kind, item.id);

const share = (item: Shareable, tags: Record<string, TagChoice>) =>
	item.kind === "smart_folder"
		? shareSmartFolder(item.id, tags)
		: shareItem(item.kind, item.id, tags);

const previewPrivate = (item: Shareable) =>
	item.kind === "smart_folder"
		? smartFolderPrivatePreview(item.id)
		: privatePreview(item.kind, item.id);

const keepPrivate = (item: Shareable, removeRules: boolean) =>
	item.kind === "smart_folder"
		? makeSmartFolderPrivate(item.id)
		: makePrivate(item.kind, item.id, removeRules);

const songs = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;

/**
 * A small mark after an item's name: a warning when it waits in Clashes, else its scope only
 * where it differs from new items' (most items share the default, so marking them all is noise).
 * Scope shows only while some destination shares library data.
 */
export function ScopeMark({ scope, held }: { scope: Scope; held: boolean }) {
	const sharing = useSharingOn();
	const usual = useDefaultScope().scope.data ?? "shared";
	if (held) {
		return (
			<StatusIcon
				focusable={false}
				icon={<TriangleAlert className="text-warning" />}
				label="Name clash"
				detail="Rename or combine it in Clashes."
			/>
		);
	}
	if (!sharing || scope === usual) {
		return null;
	}
	return scope === "local" ? (
		<StatusIcon focusable={false} icon={<Lock />} label="Only on this device" />
	) : (
		<StatusIcon focusable={false} icon={<Users />} label="Shared" />
	);
}

const SCOPE_SIDES: readonly PillSide<Scope>[] = [
	{ value: "shared", label: "Shared", hint: "Shared with the library", icon: <Users /> },
	{ value: "local", label: "Private", hint: "Only on this device", icon: <Lock />, tone: "quiet" },
];
const COMPACT_SIDES = SCOPE_SIDES.map(({ icon: _, ...side }) => side);

/**
 * Shared or private, side by side, with the current one lit. `compact` is the size of the
 * sidebar's new-item row. Choosing the other side calls `onChange`; the caller decides whether that
 * needs a confirm.
 */
export function ScopeSwitch({
	value,
	onChange,
	compact = false,
	disabled = false,
}: {
	value: Scope;
	onChange: (next: Scope) => void;
	compact?: boolean;
	disabled?: boolean;
}) {
	const phone = usePhoneLayout();
	if (phone && !compact) {
		return <ScopePill value={value} onChange={onChange} disabled={disabled} />;
	}
	return (
		<ChoicePill
			label="Who has it"
			value={value}
			onChange={onChange}
			size={compact ? "small" : "normal"}
			disabled={disabled}
			sides={compact ? COMPACT_SIDES : SCOPE_SIDES}
			// Keeps focus where it was, so the new-item row's name field stays open.
			onMouseDown={(e) => e.preventDefault()}
		/>
	);
}

/** `ScopeSwitch` on a phone. A name being typed beside it keeps its field, and so its keyboard. */
function ScopePill({
	value,
	onChange,
	disabled,
}: {
	value: Scope;
	onChange: (scope: Scope) => void;
	disabled: boolean;
}) {
	const typedIn = useRef<HTMLInputElement | null>(null);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: holds the name field's focus, presses nothing
		<div
			inert={disabled}
			onMouseDown={(e) => e.preventDefault()}
			onPointerDown={() => {
				const focused = document.activeElement;
				typedIn.current = focused instanceof HTMLInputElement ? focused : null;
			}}
			// The tab takes the focus once chosen, even where the press did not.
			onFocusCapture={() => {
				const field = typedIn.current;
				typedIn.current = null;
				field?.focus();
			}}
			className={cn("min-w-0 max-w-full", disabled && "opacity-50")}
		>
			<SegmentedPill
				label="Who has it"
				value={value}
				onChange={onChange}
				items={SCOPE_SIDES.map((o) => ({ value: o.value, label: o.label }))}
			/>
		</div>
	);
}

/** One choice per local tag a smart playlist uses, or a folder groups by. */
function TagChoices({
	tags,
	choices,
	removeLabel,
	onChoose,
}: {
	tags: readonly LocalTagUse[];
	choices: Record<string, TagChoice>;
	removeLabel: string;
	onChoose: (tag: string, choice: TagChoice) => void;
}) {
	return (
		<ul className="mt-2 space-y-2">
			{tags.map((t) => (
				<li key={t.tag} className="rounded-md border p-2 text-foreground">
					<div className="font-medium text-sm">
						{t.tag} <span className="font-normal text-muted-foreground">({songs(t.songs)})</span>
					</div>
					<div className="mt-1 flex gap-4 text-sm">
						{(["share", "remove"] as const).map((c) => (
							<RadioChoice
								key={c}
								name={`choice-${t.tag}`}
								checked={choices[t.tag] === c}
								onChange={() => onChoose(t.tag, c)}
							>
								{c === "share" ? "Share tag too" : removeLabel}
							</RadioChoice>
						))}
					</div>
				</li>
			))}
		</ul>
	);
}

/**
 * The dialog for a smart playlist that would be shared while its rules use local tags: each tag
 * is shared along or dropped from the rules, or the whole thing is cancelled. A folder that
 * groups by local tags asks the same.
 */
export function LocalTagsDialog({
	title,
	tags: unordered,
	confirmLabel,
	removeLabel = "Remove rule",
	busy,
	error,
	onCancel,
	onConfirm,
}: {
	title: string;
	tags: readonly LocalTagUse[];
	confirmLabel: string;
	/** What dropping a tag is called. */
	removeLabel?: string;
	busy?: boolean;
	/** Why the last try did not work. */
	error?: ReactNode;
	onCancel: () => void;
	onConfirm: (choices: Record<string, TagChoice>) => void;
}) {
	const [choices, setChoices] = useState<Record<string, TagChoice>>({});
	const inTagOrder = useInTagOrder();
	const tags = inTagOrder(unordered, (t) => t.tag);
	const complete = tags.every((t) => choices[t.tag]);
	const shared = tags.filter((t) => choices[t.tag] === "share");
	return (
		<ConfirmDialog
			title={title}
			confirmLabel={confirmLabel}
			busy={(busy ?? false) || !complete}
			onCancel={onCancel}
			onConfirm={() => onConfirm(choices)}
		>
			<Facts>
				<Fact tone="warn">Others cannot see these tags</Fact>
			</Facts>
			<TagChoices
				tags={tags}
				choices={choices}
				removeLabel={removeLabel}
				onChoose={(t, c) => setChoices((m) => ({ ...m, [t]: c }))}
			/>
			{shared.length > 0 && (
				<Facts className="mt-2 flex">
					{shared.map((t) => (
						<Fact key={t.tag} tone="sent">
							{t.tag}
						</Fact>
					))}
					<Fact tone="sent">{songs(shared.reduce((n, t) => n + t.songs, 0))} to everyone</Fact>
				</Facts>
			)}
			{error}
		</ConfirmDialog>
	);
}

export function ShareDialog({
	item,
	onClose,
	onDone,
}: {
	item: Shareable;
	onClose: () => void;
	onDone: () => Promise<void>;
}) {
	const preview = useQuery({
		queryKey: ["share-preview", item.kind, item.id],
		queryFn: () => previewShare(item),
		gcTime: 0,
	});
	const sharing = useMutation({
		mutationFn: (tags: Record<string, TagChoice>) => share(item, tags),
		onSuccess: async () => {
			await onDone();
			onClose();
		},
	});
	const data = preview.data;
	if (!data) {
		return preview.isError ? (
			<ConfirmDialog
				title="Could not read it"
				confirmLabel="Close"
				onCancel={onClose}
				onConfirm={onClose}
			>
				{String(preview.error)}
			</ConfirmDialog>
		) : null;
	}
	const error = sharing.isError ? (
		<ErrorLine className="mt-2">{String(sharing.error)}</ErrorLine>
	) : null;
	const word = KIND_WORD[item.kind];
	if (data.localTags.length > 0) {
		return (
			<LocalTagsDialog
				title={`Share ${word} “${data.name}”?`}
				tags={data.localTags}
				confirmLabel={`Share ${word}`}
				{...(item.kind === "smart_folder" && { removeLabel: "Stop grouping by it" })}
				busy={sharing.isPending}
				error={error}
				onCancel={onClose}
				onConfirm={(choices) => sharing.mutate(choices)}
			/>
		);
	}
	return (
		<ConfirmDialog
			title={`Share ${word} “${data.name}”?`}
			confirmLabel="Share"
			busy={sharing.isPending}
			onCancel={onClose}
			onConfirm={() => sharing.mutate({})}
		>
			{item.kind === "smart_folder" && (
				<Facts>
					<Fact tone="sent">To everyone</Fact>
				</Facts>
			)}
			{item.kind === "smart_playlist" && (
				<Facts>
					<Fact tone="sent">Rules to everyone</Fact>
				</Facts>
			)}
			{item.kind !== "smart_folder" && item.kind !== "smart_playlist" && (
				<Facts>
					<Fact tone="sent">To everyone</Fact>
					{data.songs > 0 && <Fact tone="sent">{songs(data.songs)} shown</Fact>}
					<Fact tone="changed">Edits sync both ways</Fact>
				</Facts>
			)}
			{error}
		</ConfirmDialog>
	);
}

export function PrivateDialog({
	item,
	onClose,
	onDone,
}: {
	item: Shareable;
	onClose: () => void;
	onDone: () => Promise<void>;
}) {
	const preview = useQuery({
		queryKey: ["private-preview", item.kind, item.id],
		queryFn: () => previewPrivate(item),
		gcTime: 0,
	});
	const priv = useMutation({
		mutationFn: (removeRules: boolean) => keepPrivate(item, removeRules),
		onSuccess: async () => {
			await onDone();
			onClose();
		},
	});
	const data = preview.data;
	if (!data) {
		return preview.isError ? (
			<ConfirmDialog
				title="Could not read it"
				confirmLabel="Close"
				onCancel={onClose}
				onConfirm={onClose}
			>
				{String(preview.error)}
			</ConfirmDialog>
		) : null;
	}
	return (
		<ConfirmDialog
			title={`Make ${KIND_WORD[item.kind]} “${data.name}” private?`}
			confirmLabel="Make private"
			destructive
			busy={priv.isPending}
			onCancel={onClose}
			onConfirm={() => priv.mutate(data.usedBy.length > 0)}
		>
			<Facts>
				<Fact tone="lost">Gone for everyone else</Fact>
				<Fact tone="kept">Your copy here</Fact>
			</Facts>
			{data.usedBy.length > 0 && (
				<Facts className="mt-2 flex">
					<Fact tone="lost">Its rule in smart playlists</Fact>
					{data.usedBy.map((n) => (
						<Fact key={n}>{n}</Fact>
					))}
				</Facts>
			)}
			{data.movesOut.length > 0 && (
				<Facts className="mt-2 flex">
					<Fact tone="kept">Stay shared, outside it</Fact>
					{data.movesOut.map((n) => (
						<Fact key={n}>{n}</Fact>
					))}
				</Facts>
			)}
			{priv.isError && <ErrorLine className="mt-2">{String(priv.error)}</ErrorLine>}
		</ConfirmDialog>
	);
}

/**
 * Items hidden on this device, folded under a group: one line to open the list, and each item's
 * menu brings it back.
 */
export function HiddenItems({
	items,
	onUnhide,
}: {
	items: readonly { key: string; name: string; item: ShareableItem }[];
	onUnhide: (item: ShareableItem) => void;
}) {
	const [open, setOpen] = useState(false);
	if (items.length === 0) {
		return null;
	}
	// Its rows are rows of the sidebar's list too: opening, unhiding and hiding slide them in place.
	return (
		<div {...LIST_GROUP}>
			<button
				type="button"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				className={cn(rowBase, "text-left text-xs outline-none")}
				style={{ paddingLeft: CHILD_PAD }}
			>
				<EyeOff className="size-3.5 shrink-0" />
				{items.length} hidden
			</button>
			{open &&
				items.map((h) => (
					<RowMenu
						key={h.key}
						label={h.name}
						items={[{ label: "Unhide", icon: <EyeOff />, onSelect: () => onUnhide(h.item) }]}
					>
						<div className={cn(rowBase, "pr-2 text-xs")} style={{ paddingLeft: CHILD_PAD + 14 }}>
							<span className="truncate">{h.name}</span>
						</div>
					</RowMenu>
				))}
		</div>
	);
}

import { useQueryClient } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import {
	DEVICE_ONLY_NOTE,
	FIELD_LOOK,
	FilterBuilder,
	TAG_LOOK,
	useWording,
} from "#/components/filter-builder.tsx";
import { LocalTagsDialog } from "#/components/item-sharing.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { SaveState } from "#/components/save-state.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import {
	type LocalTagUse,
	type SmartListing,
	type SmartPreview,
	type SmartRules,
	saveSmartPlaylist,
	shareItem,
	smartLocalTags,
} from "#/lib/api.ts";
import { plural } from "#/lib/export-selection.ts";
import { duration, formatBytes } from "#/lib/format.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { useRefreshItems } from "#/lib/queries.ts";
import { isRuleRow } from "#/lib/search.ts";
import { describeParts, hasRules, type Part, removeTag, sameRules } from "#/lib/smart-rules.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { useAutosave } from "#/lib/unsaved.tsx";
import { useDebounced } from "#/lib/use-debounced.ts";
import { useLibraryTags } from "#/lib/use-library-tags.ts";
import { useSavedDraft } from "#/lib/use-saved-draft.ts";
import { showSavedSmart, useSmartPreview } from "#/lib/use-smart.ts";
import { cn } from "#/lib/utils.ts";

const SUGGESTIONS = 8;

/** The library's biggest tags, one click each, while a playlist asks nothing yet. */
function Suggestions({ onPick }: { onPick: (name: string) => void }) {
	const tags = useLibraryTags();
	const used = (tags.data ?? []).filter((t) => t.trackCount > 0);
	const biggest = new Set(
		[...used].sort((a, b) => b.trackCount - a.trackCount).slice(0, SUGGESTIONS),
	);
	const top = used.filter((t) => biggest.has(t));
	if (top.length === 0) {
		return null;
	}
	return (
		<div className="flex flex-wrap items-center gap-1.5">
			<span className="text-muted-foreground text-xs">Your biggest tags:</span>
			{top.map((t) => (
				<button
					key={t.id}
					type="button"
					onClick={() => onPick(t.name)}
					{...tourTarget("smart-suggestion")}
					className="rounded-md border px-2 py-0.5 text-xs max-sm:min-h-11 max-sm:rounded-full max-sm:px-3.5 max-sm:text-sm transition-colors hover:border-primary/50 hover:bg-primary/5"
				>
					<TagName name={t.name} section="pickers" />
				</button>
			))}
		</div>
	);
}

/** The rules with `tag` in their first empty tag row, or in a tag row of its own. */
function withSuggestedTag(rules: SmartRules, tag: string): SmartRules {
	const at = rules.rows.findIndex((row) => row.kind === "tags" && row.tags.length === 0);
	if (at < 0) {
		return {
			...rules,
			rows: [...rules.rows, { kind: "tags", match: "any", tags: [tag], tagOnly: [] }],
		};
	}
	return {
		...rules,
		rows: rules.rows.map((row, i) =>
			i === at && row.kind === "tags" ? { ...row, tags: [tag] } : row,
		),
	};
}

/** A word of the sentence that stands for a rule: its icon and colour, kept on one line. */
function RuleWord({
	icon: Icon,
	className,
	title,
	children,
}: {
	icon: LucideIcon;
	className: string;
	title?: string | undefined;
	children: ReactNode;
}) {
	return (
		<span className={cn("whitespace-nowrap font-medium", className)} data-hint={title}>
			<Icon className="-mt-0.5 mr-1 inline size-3.5" aria-hidden="true" />
			{children}
		</span>
	);
}

function SentencePart({ part }: { part: Part }) {
	if ("tag" in part) {
		const look = TAG_LOOK[part.match];
		return (
			<RuleWord icon={look.icon} className={look.text}>
				<TagName name={part.tag} section="rules" />
				{part.reach === "tagOnly" && <span className="font-normal"> (no subtags)</span>}
			</RuleWord>
		);
	}
	if ("field" in part) {
		const look = FIELD_LOOK[part.field];
		return (
			<RuleWord
				icon={look.icon}
				className={look.text}
				title={part.deviceOnly ? DEVICE_ONLY_NOTE : undefined}
			>
				{part.text}
			</RuleWord>
		);
	}
	return <span>{part.text}</span>;
}

function matchLine(preview: SmartPreview | undefined): string {
	if (preview === undefined) {
		return "Counting songs…";
	}
	const count = preview.trackIds.length;
	return count === 0
		? "No songs match"
		: `${plural(count, "song")}, ${duration(preview.durationMs / 1000)}, ${formatBytes(preview.bytes)}`;
}

/** The rules in words and what they add up to: the first thing to read, kept in step with edits. */
export function Readout({
	rules,
	preview,
}: {
	rules: SmartRules;
	preview: SmartPreview | undefined;
}) {
	const wording = useWording();
	return (
		<div className="space-y-1">
			<p className="text-pretty text-sm">
				{describeParts(rules, wording).map((p, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: the sentence is rebuilt whole
					<SentencePart key={i} part={p} />
				))}
			</p>
			<p className="text-muted-foreground text-xs tabular-nums" aria-live="polite">
				{matchLine(preview)}
			</p>
		</div>
	);
}

/** Whether `after` uses a tag `before` does not. */
function tagsAdded(before: SmartRules, after: SmartRules): boolean {
	const had = new Set(before.rows.flatMap((row) => (row.kind === "tags" ? row.tags : [])));
	return after.rows.some((row) => row.kind === "tags" && row.tags.some((t) => !had.has(t)));
}

/**
 * A smart playlist's rules, saved as they change. Until the playlist is renamed by hand its name
 * follows its tag rows, so "instrumental" + "House" names itself.
 */
export function SmartRulesEditor({
	playlist,
	onRulesChange,
}: {
	playlist: SmartListing;
	/** The rules as they are being edited, before they are saved: the page's name follows them. */
	onRulesChange?: (rules: SmartRules) => void;
}) {
	const queryClient = useQueryClient();
	const [rules, setEdited] = useSavedDraft(playlist.rules, sameRules);
	const setRules = (next: SmartRules) => {
		setEdited(next);
		onRulesChange?.(next);
	};
	const refresh = useRefreshItems();
	/** Rules that would put a local tag in a shared playlist, waiting for the user's choice. */
	const [asking, setAsking] = useState<{ next: SmartRules; tags: LocalTagUse[] } | null>(null);
	const [askError, setAskError] = useState<string | null>(null);
	const change = async (next: SmartRules) => {
		if (playlist.scope === "local" || !tagsAdded(rules, next)) {
			setRules(next);
			return;
		}
		const tags = await smartLocalTags(next);
		if (tags.length === 0) {
			setRules(next);
		} else {
			setAskError(null);
			setAsking({ next, tags });
		}
	};
	const settle = async (choices: Record<string, "share" | "remove">) => {
		if (!asking) {
			return;
		}
		try {
			let next = asking.next;
			for (const t of asking.tags) {
				if (choices[t.tag] === "share") {
					await shareItem("tag", t.id);
				} else {
					next = removeTag(next, t.tag);
				}
			}
			await refresh();
			setRules(next);
			setAsking(null);
		} catch (e) {
			setAskError(String(e));
		}
	};
	const latest = useRef(playlist);
	latest.current = playlist;
	const autosave = useAutosave({
		label: `Rules of “${playlist.name}”`,
		value: rules,
		saved: playlist.rules,
		equal: sameRules,
		save: async (next) => {
			// The naming stays; the backend names it again after the new rules unless it is by hand.
			const stored = await saveSmartPlaylist({ ...latest.current, rules: next });
			void showSavedSmart(queryClient, stored);
		},
	});
	const settled = useDebounced(rules, 250);
	const preview = useSmartPreview(settled);
	return (
		// The page moves it (`useListMotion`), so the songs under it slide along with its rules.
		<div {...LIST_GROUP} className="space-y-6">
			<div className="flex items-start justify-between gap-4">
				<Readout rules={rules} preview={preview.data} />
				<SaveState status={autosave.status} error={autosave.error} />
			</div>
			<div {...LIST_GROUP} className="space-y-3">
				<FilterBuilder
					rules={rules}
					// It adds rows of rules only: the filter keeps the type, and nothing else.
					onChange={(next) => void change({ ...next, rows: next.rows.filter(isRuleRow) })}
				/>
				{!hasRules(rules) && (
					<Suggestions onPick={(tag) => void change(withSuggestedTag(rules, tag))} />
				)}
			</div>
			{preview.isError && <ErrorLine>{String(preview.error)}</ErrorLine>}
			{asking && (
				<LocalTagsDialog
					title={`“${playlist.name}” is shared. Use tags only this device has?`}
					tags={asking.tags}
					confirmLabel="Use in shared playlist"
					onCancel={() => setAsking(null)}
					onConfirm={(choices) => void settle(choices)}
				/>
			)}
			{askError && <ErrorLine>{askError}</ErrorLine>}
		</div>
	);
}

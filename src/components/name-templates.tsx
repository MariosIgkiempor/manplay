import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { FormFooter } from "#/components/form-frame.tsx";
import { ForEveryone } from "#/components/library-wide.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { SuggestInput } from "#/components/ui/suggest-input.tsx";
import {
	listTags,
	type NameTemplate,
	nameTemplateSchema,
	setNameTemplates,
	type TemplateId,
	templateIdSchema,
} from "#/lib/api.ts";
import { useLibraryWide } from "#/lib/library-wide.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { readPattern, templatePattern } from "#/lib/smart-name.ts";
import { TAG_SEP } from "#/lib/tag-tree.ts";
import { NAME_TEMPLATES_KEY, SMART_KEY, useNameTemplates } from "#/lib/use-smart.ts";

/** A template as its editor holds it: the pattern as typed. */
interface Draft {
	id: TemplateId;
	name: string;
	pattern: string;
}

const draftOf = (t: NameTemplate): Draft => ({
	id: t.id,
	name: t.name,
	pattern: templatePattern(t.pieces),
});

/** Every tag's path and the paths above it (`Genre` of `Genre/House`), which slots name most. */
function slotTags(tags: readonly { name: string }[]): string[] {
	const paths = new Set<string>();
	for (const { name } of tags) {
		const levels = name.split(TAG_SEP);
		for (let depth = 1; depth <= levels.length; depth += 1) {
			paths.add(levels.slice(0, depth).join(TAG_SEP));
		}
	}
	return [...paths].sort((a, b) => a.localeCompare(b));
}

/** A template's draft read back, or why it cannot be kept. */
function readDraft(draft: Draft, tags: readonly string[]): NameTemplate | string {
	const read = readPattern(draft.pattern, tags);
	if ("error" in read) {
		return read.error;
	}
	const parsed = nameTemplateSchema.safeParse({ ...draft, pieces: read.pieces });
	return parsed.success ? parsed.data : "Give the template a name.";
}

/**
 * Completions of a pattern while a `[tag` is being typed at its end: the pattern with that slot
 * closed on each tag that matches.
 */
function slotSuggestions(pattern: string, tags: readonly string[]): string[] {
	const open = pattern.lastIndexOf("[");
	if (open < 0 || pattern.indexOf("]", open) >= 0) {
		return [];
	}
	const typed = pattern.slice(open + 1).toLowerCase();
	const before = pattern.slice(0, open);
	return tags
		.filter((t) => t.toLowerCase().includes(typed))
		.slice(0, 8)
		.map((t) => `${before}[${t}]`);
}

/**
 * The library's name templates, to add, change and delete: a name, and the playlist's name as a
 * pattern of words and `[tag]` slots. Saved for everyone inside a shared library; the smart
 * playlists named after them follow.
 */
export function NameTemplates({ onDone }: { onDone: () => void }) {
	const saved = useNameTemplates().data;
	const library = useLibraryWide();
	const tags = useQuery({ queryKey: ["tags"], queryFn: listTags }).data ?? [];
	const paths = slotTags(tags);
	const queryClient = useQueryClient();
	const [drafts, setDrafts] = useState<Draft[] | null>(null);
	const [failed, setFailed] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const moveRows = useListMotion();
	const shown = drafts ?? (saved ?? []).map(draftOf);
	const read = shown.map((d) => readDraft(d, paths));
	const change = (id: TemplateId, edit: Partial<Draft>) =>
		setDrafts(shown.map((d) => (d.id === id ? { ...d, ...edit } : d)));
	const add = () =>
		setDrafts([
			...shown,
			{ id: templateIdSchema.parse(crypto.randomUUID()), name: "", pattern: "" },
		]);
	const save = async () => {
		const templates = read.filter((r): r is NameTemplate => typeof r !== "string");
		if (templates.length !== read.length) {
			return;
		}
		setSaving(true);
		try {
			await setNameTemplates(templates);
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: NAME_TEMPLATES_KEY }),
				queryClient.invalidateQueries({ queryKey: SMART_KEY }),
			]);
			onDone();
		} catch (e) {
			setFailed(String(e));
		} finally {
			setSaving(false);
		}
	};
	return (
		<div className="space-y-3">
			{library !== null && <ForEveryone library={library} />}
			<ul ref={moveRows} className="space-y-2">
				{shown.map((draft, i) => {
					const problem = read[i];
					return (
						<li key={draft.id} className="space-y-1">
							<div className="flex items-center gap-1.5">
								<Input
									value={draft.name}
									onChange={(e) => change(draft.id, { name: e.target.value })}
									placeholder="Name"
									aria-label="Template name"
									className="h-8 w-32 shrink-0"
								/>
								<SuggestInput
									value={draft.pattern}
									onValueChange={(pattern) => change(draft.id, { pattern })}
									suggestions={slotSuggestions(draft.pattern, paths)}
									placeholder="[Genre] [Energy]"
									aria-label={`Pattern of ${draft.name || "the template"}`}
									className="h-8 min-w-0 flex-1"
								/>
								<Button
									size="icon"
									variant="ghost"
									aria-label={`Delete ${draft.name || "the template"}`}
									onClick={() => setDrafts(shown.filter((d) => d.id !== draft.id))}
								>
									<X />
								</Button>
							</div>
							{typeof problem === "string" && draft.pattern !== "" && (
								<p className="text-destructive text-xs">{problem}</p>
							)}
						</li>
					);
				})}
			</ul>
			<Button size="sm" variant="ghost" onClick={add}>
				<Plus /> Template
			</Button>
			{failed !== null && <ErrorLine>{failed}</ErrorLine>}
			<FormFooter>
				<Button size="sm" variant="ghost" onClick={onDone}>
					Cancel
				</Button>
				<Button
					size="sm"
					disabled={saving ? true : drafts === null || read.some((r) => typeof r === "string")}
					onClick={() => void save()}
				>
					Save
				</Button>
			</FormFooter>
		</div>
	);
}

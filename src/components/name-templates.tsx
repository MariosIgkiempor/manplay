import { useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { FormFooter } from "#/components/form-frame.tsx";
import { ForEveryone } from "#/components/library-wide.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { TagField } from "#/components/tag-field.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
	type NameTemplate,
	nameTemplateSchema,
	setNameTemplates,
	type TemplateId,
	templateIdSchema,
} from "#/lib/api.ts";
import { useLibraryWide } from "#/lib/library-wide.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { readPattern, templatePattern } from "#/lib/smart-name.ts";
import { tagPaths } from "#/lib/tag-tree.ts";
import { useLibraryTags } from "#/lib/use-library-tags.ts";
import { NAME_TEMPLATES_KEY, refreshSmart, useNameTemplates } from "#/lib/use-smart.ts";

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

/** A template's draft read back, or why it cannot be kept. */
function readDraft(draft: Draft, tags: readonly string[]): NameTemplate | string {
	const read = readPattern(draft.pattern, tags);
	if ("error" in read) {
		return read.error;
	}
	const parsed = nameTemplateSchema.safeParse({ ...draft, pieces: read.pieces });
	return parsed.success ? parsed.data : "Give the template a name.";
}

/** Where the `[tag` still being typed at the end of a pattern starts, or -1 when none is. */
function openSlot(pattern: string): number {
	const open = pattern.lastIndexOf("[");
	return open >= 0 && pattern.indexOf("]", open) < 0 ? open : -1;
}

/**
 * The library's name templates, to add, change and delete: a name, and the playlist's name as a
 * pattern of words and `[tag]` slots. Saved for everyone inside a shared library; the smart
 * playlists named after them follow.
 */
export function NameTemplates({ onDone }: { onDone: () => void }) {
	const saved = useNameTemplates().data;
	const library = useLibraryWide();
	const tags = useLibraryTags().data ?? [];
	const paths = tagPaths(tags);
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
				refreshSmart(queryClient),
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
			<ul ref={moveRows} className="space-y-2 max-sm:space-y-4">
				{shown.map((draft, i) => {
					const problem = read[i];
					return (
						<li key={draft.id} className="space-y-1">
							<div className="flex items-center gap-1.5 max-sm:flex-wrap">
								<Input
									value={draft.name}
									onChange={(e) => change(draft.id, { name: e.target.value })}
									placeholder="Name"
									aria-label="Template name"
									className="h-8 w-32 shrink-0 max-sm:w-auto max-sm:flex-1"
								/>
								<TagField
									value={draft.pattern}
									onValueChange={(pattern) => change(draft.id, { pattern })}
									queryOf={(pattern) => {
										const slot = openSlot(pattern);
										return slot < 0 ? null : pattern.slice(slot + 1);
									}}
									withTag={(name) => `${draft.pattern.slice(0, openSlot(draft.pattern))}[${name}]`}
									offers={() => true}
									makesNew={false}
									placeholder="[Genre] [Energy]"
									aria-label={`Pattern of ${draft.name || "the template"}`}
									className="min-w-0 flex-1 max-sm:order-last max-sm:basis-full"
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
